"""Data export and account deletion, across every table that holds user data."""

from __future__ import annotations

import asyncio
import io
import logging
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import func, select, text
from starlette.types import Message

from buddy_coach.core.db import Database
from buddy_coach.core.deps import get_clock
from buddy_coach.demo import seed
from buddy_coach.integrations.service import IntegrationsService
from buddy_coach.maintenance import sweep_orphans, user_tables
from buddy_coach.meals.service import MealService
from buddy_coach.media.deps import get_photo_storage
from buddy_coach.media.storage import LocalPhotoStorage
from buddy_coach.models_registry import Base
from tests.support import (
    VALID_PROFILE,
    asgi_request,
    enable_totp,
    last_code,
    make_settings,
    register_and_login,
)

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 19, 21, 0, tzinfo=UTC)
PASSWORD = "demo-password-2026"
EXCLUDED_KEYS = {
    "password_hash",
    "is_active",
    "jti_hash",
    "refresh_token",
    "access_token",
    "access_expires_at",
    "cursor",
    "secret",
    "secret_sealed",
    "code_hmac",
    "recovery_codes",
    "mfa_token",
    "message_sealed",
    "reply_sealed",
}


@pytest.fixture(autouse=True)
def setup(app: FastAPI, tmp_path: Path) -> Iterator[Path]:
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        integrations_key=Fernet.generate_key().decode(),
        fake_providers=True,
    )
    app.dependency_overrides[get_photo_storage] = lambda: LocalPhotoStorage(str(tmp_path))
    yield tmp_path
    app.dependency_overrides.clear()


class Athlete:
    def __init__(self, user_id: uuid.UUID, access: str, refresh: str) -> None:
        self.id = user_id
        self.access = access
        self.refresh = refresh
        self.headers = {"Authorization": f"Bearer {access}"}
        self.recovery_codes: list[str] = []


async def _seeded(app: FastAPI, client: httpx.AsyncClient, email: str) -> Athlete:
    assert await seed(email, PASSWORD, NOW, days=3, app=app)
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    tokens = (
        await client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    ).json()
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    me = (await client.get("/api/v1/users/me", headers=headers)).json()
    return Athlete(uuid.UUID(me["id"]), tokens["access_token"], tokens["refresh_token"])


async def _with_photo_and_connection(client: httpx.AsyncClient, athlete: Athlete) -> None:
    image = io.BytesIO()
    Image.new("RGB", (800, 600), "green").save(image, format="JPEG")
    photo = await client.post(
        "/api/v1/photos",
        params={"kind": "progress"},
        content=image.getvalue(),
        headers={**athlete.headers, "Content-Type": "image/jpeg"},
    )
    assert photo.status_code == 201, photo.text
    started = await client.post("/api/v1/integrations/withings/connect", headers=athlete.headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    connected = await client.post(
        "/api/v1/integrations/withings/callback", json=query, headers=athlete.headers
    )
    assert connected.status_code == 200, connected.text
    pending = await client.post("/api/v1/integrations/whoop/connect", headers=athlete.headers)
    assert pending.status_code == 200, pending.text


async def _rows(app: FastAPI, user_id: uuid.UUID) -> dict[str, int]:
    """Rows of the user in every table with a ``user_id`` column or a foreign key to such a table
    (e.g. a connection's sync runs), and the account itself."""
    database: Database = app.state.db
    counts: dict[str, int] = {}
    async with database.session_factory() as session:
        for table in Base.metadata.sorted_tables:
            column = table.c.get("user_id")
            if table.name == "identity_users":
                column = table.c.id
            query = select(func.count()).select_from(table).where(column == user_id)
            if column is None:
                parents = [
                    fk
                    for fk in table.foreign_keys
                    if "user_id" in fk.column.table.c and fk.column.table.name != "identity_users"
                ]
                if not parents:
                    continue
                parent = parents[0].column.table
                query = (
                    select(func.count())
                    .select_from(table.join(parent))
                    .where(parent.c.user_id == user_id)
                )
            counts[table.name] = (await session.execute(query)).scalar_one()
    return counts


async def _two_athletes(app: FastAPI, client: httpx.AsyncClient) -> tuple[Athlete, Athlete]:
    a = await _seeded(app, client, "a@example.com")
    await _with_photo_and_connection(client, a)
    forgot = await client.post("/api/v1/auth/password/forgot", json={"email": "a@example.com"})
    assert forgot.status_code == 202  # an e-mail code: a row in identity_email_codes
    # Two-step login (identity_totp, identity_recovery_codes) and a login waiting for it
    # (identity_mfa_challenges); the tokens above stay valid.
    _, codes = await enable_totp(client, a.headers, PASSWORD)
    # Turning it on ended A's sessions: log in again with a recovery code.
    login = "/api/v1/auth/login"
    first = await client.post(login, json={"email": "a@example.com", "password": PASSWORD})
    tokens = await client.post(
        "/api/v1/auth/mfa",
        json={
            "mfa_token": first.json()["mfa_token"],
            "method": "recovery_code",
            "code": codes[0],
        },
    )
    a = Athlete(a.id, tokens.json()["access_token"], tokens.json()["refresh_token"])
    # An exchange with the coach (coach_turns).
    chat = await client.post(
        "/api/v1/coach/chat", json={"message": "What should I eat?"}, headers=a.headers
    )
    assert chat.json()["turn_id"], chat.text
    # A night from the phone's health store (recovery_days).
    night = await client.post(
        "/api/v1/recovery/import",
        json={
            "source": "apple_health",
            "nights": [
                {
                    "ended_at": NOW.isoformat(),
                    "sleep_min": 430,
                    "hrv_ms": 61,
                    "hrv_method": "sdnn",
                    "resting_hr": 52,
                }
            ],
        },
        headers=a.headers,
    )
    assert night.json()["created"] == 1, night.text
    # A confirmed backup address (identity_backup_emails), set with another recovery code.
    backup = await client.put(
        "/api/v1/users/me/backup-email",
        json={"email": "a.backup@example.com", "password": PASSWORD, "code": codes[1]},
        headers=a.headers,
    )
    assert backup.status_code == 202, backup.text
    confirmed = await client.post(
        "/api/v1/users/me/backup-email/verify",
        json={"code": last_code(client, "a.backup@example.com")},
        headers=a.headers,
    )
    assert confirmed.status_code == 204, confirmed.text
    # A new address waiting for its code (identity_email_changes).
    moving = await client.put(
        "/api/v1/users/me/email",
        json={"email": "a.new@example.com", "password": PASSWORD, "code": codes[2]},
        headers=a.headers,
    )
    assert moving.status_code == 202, moving.text
    a.recovery_codes = codes[3:]
    waiting = await client.post(login, json={"email": "a@example.com", "password": PASSWORD})
    assert waiting.json()["status"] == "mfa_required"
    # A recovery after a lost phone (identity_mfa_recoveries); the login stays waiting.
    recovery = await client.post(
        "/api/v1/auth/mfa/recovery", json={"mfa_token": waiting.json()["mfa_token"]}
    )
    assert recovery.status_code == 202, recovery.text
    # Starting it used the step up: one more login waits for its second factor.
    again = await client.post(login, json={"email": "a@example.com", "password": PASSWORD})
    assert again.json()["status"] == "mfa_required"
    b = await _seeded(app, client, "b@example.com")
    return a, b


async def test_deleting_an_account_removes_every_row_and_file(
    app: FastAPI, client: httpx.AsyncClient, setup: Path
) -> None:
    a, b = await _two_athletes(app, client)
    before_a = await _rows(app, a.id)
    before_b = await _rows(app, b.id)
    # Every table with user data has rows for A, so the test proves each one is erased: a new
    # table makes this fail until the seed above fills it and its module erases it.
    assert all(count > 0 for count in before_a.values()), before_a
    assert (setup / str(a.id)).is_dir()

    response = await client.post(
        "/api/v1/account/delete", json={"password": PASSWORD}, headers=a.headers
    )

    assert response.status_code == 204, response.text
    assert await _rows(app, a.id) == dict.fromkeys(before_a, 0)
    assert await _rows(app, b.id) == before_b
    assert not (setup / str(a.id)).exists()
    assert (await client.get("/api/v1/users/me", headers=a.headers)).status_code == 401
    refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": a.refresh})
    assert refresh.status_code == 401
    login = await client.post(
        "/api/v1/auth/login", json={"email": "a@example.com", "password": PASSWORD}
    )
    assert login.status_code == 401
    assert (await client.get("/api/v1/users/me", headers=b.headers)).status_code == 200


async def test_a_wrong_password_is_403_and_changes_nothing(
    app: FastAPI, client: httpx.AsyncClient, setup: Path
) -> None:
    a, _ = await _two_athletes(app, client)
    before = await _rows(app, a.id)

    response = await client.post(
        "/api/v1/account/delete", json={"password": "not-the-password"}, headers=a.headers
    )

    assert response.status_code == 403
    assert response.json()["code"] == "invalid_password"
    assert await _rows(app, a.id) == before
    assert (setup / str(a.id)).is_dir()
    assert (await client.get("/api/v1/users/me", headers=a.headers)).status_code == 200
    refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": a.refresh})
    assert refresh.status_code == 200


async def test_a_failed_deletion_unblocks_the_account_for_a_retry(
    app: FastAPI, client: httpx.AsyncClient, setup: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    a, _ = await _two_athletes(app, client)
    before = await _rows(app, a.id)

    async def broken(self: MealService, user_id: uuid.UUID) -> None:
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(MealService, "erase_user", broken)
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as failing:
        response = await failing.post(
            "/api/v1/account/delete", json={"password": PASSWORD}, headers=a.headers
        )
    assert response.status_code == 500

    after = await _rows(app, a.id)
    # Only the refresh tokens changed: revoked, not deleted.
    assert after == before
    assert (setup / str(a.id)).is_dir()
    refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": a.refresh})
    assert refresh.status_code == 401
    login = await client.post(
        "/api/v1/auth/login", json={"email": "a@example.com", "password": PASSWORD}
    )
    assert login.json()["status"] == "mfa_required"  # A has two-step login
    tokens = await client.post(
        "/api/v1/auth/mfa",
        json={
            "mfa_token": login.json()["mfa_token"],
            "method": "recovery_code",
            "code": a.recovery_codes[0],
        },
    )
    assert tokens.status_code == 200, tokens.text
    headers = {"Authorization": f"Bearer {tokens.json()['access_token']}"}

    monkeypatch.undo()
    retry = await client.post(
        "/api/v1/account/delete", json={"password": PASSWORD}, headers=headers
    )
    assert retry.status_code == 204
    assert await _rows(app, a.id) == dict.fromkeys(before, 0)
    assert not (setup / str(a.id)).exists()


async def test_the_sweep_deletes_rows_without_an_account_and_keeps_every_other(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    a, b = await _two_athletes(app, client)
    before_a = await _rows(app, a.id)
    before_b = await _rows(app, b.id)
    database: Database = app.state.db
    async with database.engine.begin() as conn:
        # A's account goes while its rows stay (what a request in flight during the deletion
        # leaves behind, in every table at once); B is blocked, as during its own deletion.
        await conn.execute(text("DELETE FROM identity_users WHERE id = :id"), {"id": a.id})
        await conn.execute(
            text("UPDATE identity_users SET is_active = false WHERE id = :id"), {"id": b.id}
        )

    removed = await sweep_orphans(database, batch=2)  # several batches per table

    assert await _rows(app, a.id) == dict.fromkeys(before_a, 0)
    assert await _rows(app, b.id) == before_b
    # Every table of a module (not identity's, whose rows go with the account) had rows of A.
    modules = {t.name for t in user_tables() if not t.name.startswith("identity_")}
    assert set(removed) == modules
    assert removed["meals_entries"] == before_a["meals_entries"]
    assert await sweep_orphans(database) == {}  # nothing left: safe to repeat


async def test_the_sweep_covers_every_table_with_a_user_id_column(app: FastAPI) -> None:
    """Read from the migrated database, so a table the models do not know fails here."""
    database: Database = app.state.db
    async with database.engine.connect() as conn:
        found = await conn.execute(
            text(
                "SELECT table_name FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND column_name = 'user_id'"
            )
        )
        tables = {row[0] for row in found}
    assert tables == {t.name for t in user_tables()}
    assert "meals_entries" in tables


async def test_an_unexpected_revoke_failure_still_deletes_the_account(
    app: FastAPI, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    a, b = await _two_athletes(app, client)
    before_a = await _rows(app, a.id)
    before_b = await _rows(app, b.id)

    async def broken(self: IntegrationsService, user_id: uuid.UUID) -> None:
        raise RuntimeError("a bug in a provider client")

    monkeypatch.setattr(IntegrationsService, "revoke_user", broken)
    response = await client.post(
        "/api/v1/account/delete", json={"password": PASSWORD}, headers=a.headers
    )

    assert response.status_code == 204, response.text
    assert await _rows(app, a.id) == dict.fromkeys(before_a, 0)
    assert await _rows(app, b.id) == before_b


async def test_deleting_needs_a_login(client: httpx.AsyncClient) -> None:
    response = await client.post("/api/v1/account/delete", json={"password": PASSWORD})
    assert response.status_code == 401


def _keys(value: Any) -> set[str]:
    if isinstance(value, dict):
        return set(value) | {k for v in value.values() for k in _keys(v)}
    if isinstance(value, list):
        return {k for v in value for k in _keys(v)}
    return set()


async def test_the_export_has_every_section_and_no_secrets(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    a, _ = await _two_athletes(app, client)
    counts = await _rows(app, a.id)

    response = await client.get("/api/v1/privacy/export", headers=a.headers)

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.headers["content-disposition"] == (
        'attachment; filename="buddy-coach-export-2026-11-19.json"'
    )
    data = response.json()
    assert data["account"] == {
        "email": "a@example.com",
        "created_at": data["account"]["created_at"],
        "email_verified_at": data["account"]["email_verified_at"],
        "two_factor": {"totp": True, "recovery_codes_left": 7},
        "backup_email": {
            "email": "a.backup@example.com",
            "verified_at": data["account"]["backup_email"]["verified_at"],
            "created_at": data["account"]["backup_email"]["created_at"],
        },
        "email_change": {
            "new_email": "a.new@example.com",
            "requested_at": data["account"]["email_change"]["requested_at"],
            "old_email": None,
            "changed_at": None,
        },
        "mfa_recoveries": [
            {
                "requested_at": data["account"]["mfa_recoveries"][0]["requested_at"],
                "eligible_at": data["account"]["mfa_recoveries"][0]["eligible_at"],
                "cancelled_at": None,
                "completed_at": None,
            }
        ],
        "sessions": data["account"]["sessions"],
    }
    assert data["account"]["sessions"]
    assert data["account"]["backup_email"]["verified_at"] is not None
    assert data["account"]["email_verified_at"] is not None
    assert data["profile"]["locale"] == "en"
    assert len(data["goals"]) == counts["profile_goals"]
    assert len(data["checkins"]) == counts["checkin_daily"]
    assert data["recovery"] == [
        {
            "day": data["recovery"][0]["day"],
            "source": "apple_health",
            "sleep_min": 430,
            "hrv_ms": 61.0,
            "hrv_method": "sdnn",
            "resting_hr": 52.0,
        }
    ]
    assert len(data["workouts"]) == counts["workouts_sessions"]
    assert len(data["weights"]) == counts["body_weights"]
    assert len(data["meals"]) == counts["meals_entries"]
    [exchange] = data["coach"]
    assert set(exchange) == {"id", "message", "language", "asked_at", "reply"}
    assert exchange["message"] == "What should I eat?"
    assert "development coach" in exchange["reply"]["text"]
    assert [set(p) for p in data["photos"]] == [{"id", "kind", "day", "width", "height"}]
    assert [c["provider"] for c in data["connections"]] == ["withings"]
    assert set(data["connections"][0]) == {
        "provider",
        "created_at",
        "last_sync_at",
        "needs_reauth",
        "provider_user_id",
        "imports",
        "runs",
    }
    assert len(data["connections"][0]["runs"]) == counts["integrations_sync_runs"] == 1
    assert set(data["connections"][0]["runs"][0]) == {
        "started_at",
        "trigger",
        "outcome",
        "created",
        "updated",
        "skipped",
        "error_code",
    }
    assert [(c["purpose"], c["granted"], c["version"]) for c in data["consents"]] == [
        ("health_data", True, 2),
        ("ai_coach", True, 2),
    ]
    assert set(data["consents"][0]) == {"purpose", "granted", "version", "changed_at"}
    assert not _keys(data) & EXCLUDED_KEYS


async def test_the_export_needs_a_login(client: httpx.AsyncClient) -> None:
    assert (await client.get("/api/v1/privacy/export")).status_code == 401


async def test_a_deleted_workout_is_exported_until_the_account_is_erased(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    a = await _seeded(app, client, "a@example.com")
    [first, *_] = (await client.get("/api/v1/workouts", headers=a.headers)).json()
    deleted = await client.delete(f"/api/v1/workouts/{first['id']}", headers=a.headers)
    assert deleted.status_code == 204

    data = (await client.get("/api/v1/privacy/export", headers=a.headers)).json()

    [gone] = [w for w in data["workouts"] if w["id"] == first["id"]]
    assert gone["deleted_at"] is not None
    assert all(w["deleted_at"] is None for w in data["workouts"] if w["id"] != first["id"])
    erased = await client.post(
        "/api/v1/account/delete", json={"password": PASSWORD}, headers=a.headers
    )
    assert erased.status_code == 204
    assert (await _rows(app, a.id))["workouts_sessions"] == 0


async def test_no_browser_or_proxy_keeps_a_copy_of_health_data(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    for path in (
        "profile",
        "goals",
        "checkins",
        "nutrition/targets/today",
        "workouts",
        "training/load",
        "body/weights",
        "meals/entries",
        "photos",
        "integrations",
        "privacy/export",
        "privacy/consents",
    ):
        response = await client.get(f"/api/v1/{path}", headers=headers)
        assert (response.status_code, response.headers["cache-control"]) == (200, "no-store"), path
    refused = await client.get("/api/v1/profile")
    assert (refused.status_code, refused.headers["cache-control"]) == (401, "no-store")
    assert "cache-control" not in (await client.get("/health/live")).headers


async def test_json_export_timeout_logs_export_stream_aborted_without_final_chunk(
    app: FastAPI,
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    headers = await register_and_login(client)
    sent: list[Message] = []

    async def blocked(message: Message) -> None:
        sent.append(message)
        await asyncio.Event().wait()

    async def _stays() -> Message:
        await asyncio.Event().wait()
        return {"type": "http.disconnect"}

    caplog.set_level(logging.WARNING)
    with monkeypatch.context() as patch:
        patch.setattr("buddy_coach.privacy.router.SEND_TIMEOUT_S", 0)
        await app(asgi_request("/api/v1/privacy/export", headers), _stays, blocked)

    assert not any(m["type"] == "http.response.body" and not m.get("more_body", True) for m in sent)
    aborted = [r for r in caplog.records if r.message == "export_stream_aborted"]
    assert len(aborted) == 1
    assert aborted[0].exc_info is None
    assert not any(r.message == "unhandled_error" for r in caplog.records)


async def test_json_export_mid_stream_failure_logs_export_json_failed(
    app: FastAPI,
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    headers = await register_and_login(client)
    user_id = (await client.get("/api/v1/users/me", headers=headers)).json()["id"]

    async def broken(*_: object) -> Any:
        yield '{"exported_at":'
        raise RuntimeError("boom")

    caplog.set_level(logging.WARNING, logger="buddy_coach.privacy.service")
    with monkeypatch.context() as patch:
        patch.setattr("buddy_coach.privacy.service.PrivacyService._document", broken)
        with pytest.raises(RuntimeError, match="boom"):
            await client.get("/api/v1/privacy/export", headers=headers)

    failed = [r for r in caplog.records if r.message == "export_json_failed"]
    assert len(failed) == 1
    assert getattr(failed[0], "user_id", None) == user_id
