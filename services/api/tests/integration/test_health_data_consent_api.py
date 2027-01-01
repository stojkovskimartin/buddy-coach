"""The health-data consent on the server (ADR-0016): every router that processes health data
refuses without it, works again once it is given; accounts, consents, export, deletion and
removing single entries stay open; withdrawing keeps what is stored and stops syncs."""

from __future__ import annotations

import io
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from PIL import Image
from sqlalchemy import text

from buddy_coach.consent import domain
from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.integrations.fake import FakeClient
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, agree, make_settings, register_and_login

pytestmark = pytest.mark.integration

API = "/api/v1"
HEALTH = f"{API}/privacy/consents/health_data"

# One read per protected router, and what it answers with the consent.
READS: list[tuple[str, int]] = [
    ("/profile", 200),
    ("/goals", 200),
    ("/checkins", 200),
    ("/nutrition/targets/today", 200),
    ("/workouts", 200),
    ("/training/load", 200),
    ("/body/weights", 200),
    ("/meals/entries", 200),
    ("/photos", 200),
    ("/food-recognition/status", 200),
]
CHECKIN = {"sleep_quality": 4, "soreness": 2, "mood": 4}
MEAL = {
    "meal": "breakfast",
    "name": "Oats",
    "grams": 80,
    "kcal": 300,
    "protein_g": 10,
    "carbs_g": 50,
    "fat_g": 6,
}
WORKOUT = {
    "activity": "running",
    "started_at": "2026-11-20T07:00:00+01:00",
    "duration_min": 40,
    "rpe": 6,
}
# Writes that would add health data.
WRITES: list[tuple[str, str, dict[str, Any]]] = [
    ("PUT", "/profile", VALID_PROFILE),
    ("PATCH", "/profile", {"weight_kg": 80}),
    ("POST", "/goals", {"goal_type": "maintain_weight", "title": "Steady"}),
    ("PUT", "/checkins/today", CHECKIN),
    ("POST", "/workouts", WORKOUT),
    ("POST", "/body/weights", {"weight_kg": 80}),
    ("POST", "/meals/entries", MEAL),
]


@pytest.fixture
def fake_providers(app: FastAPI) -> None:
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        integrations_key=Fernet.generate_key().decode(),
        fake_providers=True,
    )


async def _athlete(client: httpx.AsyncClient) -> dict[str, str]:
    headers = await register_and_login(client)
    response = await client.put(f"{API}/profile", json=VALID_PROFILE, headers=headers)
    assert response.status_code == 200, response.text
    return headers


def _jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (64, 48), "green").save(buffer, "JPEG")
    return buffer.getvalue()


async def _connect(client: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, Any]:
    started = await client.post(f"{API}/integrations/withings/connect", headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    connected = await client.post(
        f"{API}/integrations/withings/callback", json=query, headers=headers
    )
    assert connected.status_code == 200, connected.text
    return dict(connected.json())


async def _withdraw(client: httpx.AsyncClient, headers: dict[str, str]) -> None:
    response = await client.put(HEALTH, json={"granted": False}, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["current"] is False


def _refused(response: httpx.Response) -> None:
    assert response.status_code == 403, response.text
    body = response.json()
    assert (body["code"], body["purpose"]) == ("consent_required", "health_data")


@pytest.mark.parametrize(("path", "status"), READS)
async def test_each_protected_router_refuses_without_consent_and_works_after_it(
    client: httpx.AsyncClient, path: str, status: int
) -> None:
    headers = await _athlete(client)
    assert (await client.get(f"{API}{path}", headers=headers)).status_code == status

    await _withdraw(client, headers)
    _refused(await client.get(f"{API}{path}", headers=headers))

    given = await client.put(HEALTH, json=agree("health_data"), headers=headers)
    assert given.json()["current"] is True
    assert (await client.get(f"{API}{path}", headers=headers)).status_code == status


@pytest.mark.parametrize(("method", "path", "body"), WRITES)
async def test_nothing_new_is_stored_without_consent(
    client: httpx.AsyncClient, method: str, path: str, body: dict[str, Any]
) -> None:
    headers = await _athlete(client)
    await _withdraw(client, headers)
    _refused(await client.request(method, f"{API}{path}", json=body, headers=headers))

    export = (await client.get(f"{API}/privacy/export", headers=headers)).json()
    assert export["goals"] == []
    assert export["checkins"] == []
    assert export["workouts"] == []
    assert export["weights"] == []
    assert export["meals"] == []

    await client.put(HEALTH, json=agree("health_data"), headers=headers)
    accepted = await client.request(method, f"{API}{path}", json=body, headers=headers)
    assert accepted.status_code in (200, 201), accepted.text


async def test_uploads_are_refused_before_the_file_is_read(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await _withdraw(client, headers)
    _refused(
        await client.post(
            f"{API}/photos",
            params={"kind": "meal"},
            content=b"\xff\xd8 not even a jpeg",
            headers={**headers, "Content-Type": "image/jpeg"},
        )
    )
    _refused(
        await client.post(
            f"{API}/workouts/fit",
            content=b"not a fit file",
            headers={**headers, "Content-Type": "application/octet-stream"},
        )
    )


async def test_stored_data_stays_and_can_be_exported_or_deleted_without_consent(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    weight = await client.post(f"{API}/body/weights", json={"weight_kg": 81.5}, headers=headers)
    assert weight.status_code == 201
    await _withdraw(client, headers)

    assert (await client.get(f"{API}/users/me", headers=headers)).status_code == 200
    consents = await client.get(f"{API}/privacy/consents", headers=headers)
    assert consents.status_code == 200
    export = await client.get(f"{API}/privacy/export", headers=headers)
    assert export.status_code == 200
    data = export.json()
    assert [w["weight_kg"] for w in data["weights"]] == [81.5]
    assert data["profile"]["height_cm"] == VALID_PROFILE["height_cm"]
    assert [(c["purpose"], c["granted"]) for c in data["consents"]] == [
        ("health_data", True),
        ("health_data", False),
    ]

    deleted = await client.post(
        f"{API}/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert deleted.status_code == 204


async def test_the_coach_refuses_but_still_answers_a_crisis(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await client.put(f"{API}/privacy/consents/ai_coach", json=agree("ai_coach"), headers=headers)
    await _withdraw(client, headers)

    _refused(await client.post(f"{API}/coach/chat", json={"message": "hi"}, headers=headers))
    crisis = await client.post(
        f"{API}/coach/chat", json={"message": "I fainted during my run"}, headers=headers
    )
    assert crisis.status_code == 200
    assert crisis.json()["safety_category"] == "emergency"


async def test_withdrawing_stops_syncing_a_connected_account(
    client: httpx.AsyncClient, fake_providers: None
) -> None:
    headers = await _athlete(client)
    connected = await _connect(client, headers)
    assert connected["created"] > 0
    await _withdraw(client, headers)

    _refused(await client.post(f"{API}/integrations/withings/sync", headers=headers))
    _refused(await client.post(f"{API}/integrations/whoop/connect", headers=headers))
    export = (await client.get(f"{API}/privacy/export", headers=headers)).json()
    assert len(export["weights"]) == connected["created"]  # kept, nothing new
    assert [c["provider"] for c in export["connections"]] == ["withings"]


async def test_an_unauthenticated_call_is_401_not_403(client: httpx.AsyncClient) -> None:
    assert (await client.get(f"{API}/profile")).status_code == 401


async def test_an_account_without_any_decision_is_refused(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    async with app.state.db.engine.begin() as conn:  # an account from before consents existed
        await conn.execute(text("DELETE FROM consent_records"))
    _refused(await client.get(f"{API}/checkins", headers=headers))


async def test_a_new_version_of_the_health_data_purpose_asks_again(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await _athlete(client)
    newer = domain.CURRENT_VERSIONS[ConsentPurpose.HEALTH_DATA] + 1
    monkeypatch.setitem(domain.CURRENT_VERSIONS, ConsentPurpose.HEALTH_DATA, newer)
    _refused(await client.get(f"{API}/meals/entries", headers=headers))
    await client.put(HEALTH, json=agree("health_data"), headers=headers)
    assert (await client.get(f"{API}/meals/entries", headers=headers)).status_code == 200


async def test_health_answers_need_the_current_consent_and_are_exported_and_erased(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    async with app.state.db.engine.begin() as conn:  # agreed to the text before the health check
        await conn.execute(text("UPDATE consent_records SET purpose_version = 2"))
    answers = {
        "health_points": ["injury"],
        "injury_areas": ["knee"],
        "cleared_points": ["injury"],
        "diet_type": "halal",
        "allergies": ["nuts"],
        "meals_per_day": 3,
    }
    _refused(await client.patch(f"{API}/profile", json=answers, headers=headers))
    old_text = await client.put(HEALTH, json={"granted": True, "version": 2}, headers=headers)
    assert (old_text.status_code, old_text.json()["code"]) == (409, "consent_text_outdated")
    _refused(await client.patch(f"{API}/profile", json=answers, headers=headers))

    await client.put(HEALTH, json=agree("health_data"), headers=headers)
    saved = await client.patch(f"{API}/profile", json=answers, headers=headers)
    assert saved.status_code == 200, saved.text
    await _withdraw(client, headers)
    _refused(await client.get(f"{API}/profile", headers=headers))
    _refused(await client.get(f"{API}/planning/week", headers=headers))
    exported = (await client.get(f"{API}/privacy/export", headers=headers)).json()["profile"]
    assert {name: exported[name] for name in answers} == answers

    erased = await client.post(
        f"{API}/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert erased.status_code == 204
    async with app.state.db.engine.connect() as conn:
        left = await conn.scalar(text("SELECT count(*) FROM profile_profiles"))
    assert left == 0


async def test_consent_is_per_user(client: httpx.AsyncClient) -> None:
    a = await register_and_login(client, "a@example.com")
    b = await register_and_login(client, "b@example.com")
    await _withdraw(client, a)
    _refused(await client.get(f"{API}/goals", headers=a))
    assert (await client.get(f"{API}/goals", headers=b)).status_code == 200


async def test_single_entries_photos_and_connections_can_be_removed_without_consent(
    client: httpx.AsyncClient, fake_providers: None
) -> None:
    headers = await _athlete(client)
    weight = (
        await client.post(f"{API}/body/weights", json={"weight_kg": 80}, headers=headers)
    ).json()
    meal = (await client.post(f"{API}/meals/entries", json=MEAL, headers=headers)).json()
    workout = (await client.post(f"{API}/workouts", json=WORKOUT, headers=headers)).json()
    photo = (
        await client.post(
            f"{API}/photos",
            params={"kind": "progress"},
            content=_jpeg(),
            headers={**headers, "Content-Type": "image/jpeg"},
        )
    ).json()
    await _connect(client, headers)
    await _withdraw(client, headers)

    providers = await client.get(f"{API}/integrations", headers=headers)
    assert providers.status_code == 200
    assert {p["provider"]: p["connected"] for p in providers.json()}["withings"] is True
    for path in (
        f"/body/weights/{weight['id']}",
        f"/meals/entries/{meal['id']}",
        f"/workouts/{workout['id']}",
        f"/photos/{photo['id']}",
        "/integrations/withings",
    ):
        response = await client.delete(f"{API}{path}", headers=headers)
        assert response.status_code == 204, (path, response.text)

    export = (await client.get(f"{API}/privacy/export", headers=headers)).json()
    assert export["meals"] == []
    assert export["photos"] == []
    assert export["connections"] == []
    sources = {w["source"] for w in export["weights"]}
    assert sources == {"withings"}  # the hand-entered weight is gone; the synced ones stay
    assert [w["deleted_at"] is not None for w in export["workouts"]] == [True]


async def test_a_consent_withdrawn_during_a_sync_stores_nothing(
    client: httpx.AsyncClient,
    fake_providers: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers = await _athlete(client)
    pull = FakeClient.pull

    async def withdrawn_while_pulling(self: FakeClient, *args: Any) -> Any:
        pulled = await pull(self, *args)
        await client.put(HEALTH, json={"granted": False}, headers=headers)  # another tab
        return pulled

    monkeypatch.setattr(FakeClient, "pull", withdrawn_while_pulling)
    started = await client.post(f"{API}/integrations/withings/connect", headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    _refused(
        await client.post(f"{API}/integrations/withings/callback", json=query, headers=headers)
    )

    export = (await client.get(f"{API}/privacy/export", headers=headers)).json()
    assert export["weights"] == []
    assert [(c["provider"], c["last_sync_at"]) for c in export["connections"]] == [
        ("withings", None)  # the claim is released: a sync works at once after consenting
    ]
