"""Connections hub: status, sync history, import choices, re-auth, consent and revoking."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from sqlalchemy import func, select, text

from buddy_coach.core.db import Database
from buddy_coach.core.deps import get_clock
from buddy_coach.integrations.clients import Pulled, Tokens
from buddy_coach.integrations.deps import get_provider_clients
from buddy_coach.integrations.domain import (
    MAX_RUNS,
    Provider,
    ProviderError,
    ReconnectRequiredError,
    SyncOutcome,
    SyncTrigger,
)
from buddy_coach.integrations.fake import FakeClient
from buddy_coach.integrations.models import SyncRun
from buddy_coach.integrations.polar import API_URL, PolarClient
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, make_settings, register_and_login
from tests.unit.test_integrations_polar import FakePolar, _exercise

pytestmark = pytest.mark.integration

URL = "/api/v1/integrations"
REDIRECT = "http://localhost:5173/connections/callback"
NOW = datetime(2030, 6, 1, 18, 0, tzinfo=UTC)


class Clock:
    def __init__(self) -> None:
        self.now = NOW

    def __call__(self) -> datetime:
        return self.now


class Scripted(FakeClient):
    """The fake provider, counting pulls and revokes, failing on demand."""

    def __init__(self, provider: Provider) -> None:
        super().__init__(provider, REDIRECT)
        self.pulls = 0
        self.cursors: list[int | None] = []
        self.revoked: list[tuple[str, str | None]] = []
        self.fail: Exception | None = None
        self.refresh_fail: Exception | None = None

    async def refresh(self, refresh_token: str, now: datetime) -> Tokens:
        if self.refresh_fail is not None:
            raise self.refresh_fail
        return await super().refresh(refresh_token, now)

    async def pull(self, access_token: str, now: datetime, cursor: int | None) -> Pulled:
        self.pulls += 1
        self.cursors.append(cursor)
        if self.fail is not None:
            raise self.fail
        return await super().pull(access_token, now, cursor)

    async def revoke(self, access_token: str, provider_user_id: str | None) -> None:
        self.revoked.append((access_token, provider_user_id))
        if self.fail is not None:
            raise self.fail


@pytest.fixture
def clock(app: FastAPI) -> Iterator[Clock]:
    clock = Clock()
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        integrations_key=Fernet.generate_key().decode(),
    )
    app.dependency_overrides[get_clock] = lambda: clock
    yield clock
    app.dependency_overrides.clear()


@pytest.fixture
def withings(app: FastAPI, clock: Clock) -> Scripted:
    client = Scripted(Provider.WITHINGS)
    app.dependency_overrides[get_provider_clients] = lambda: {Provider.WITHINGS: client}
    return client


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    profile = await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    assert profile.status_code == 200
    return headers


async def _connect(client: httpx.AsyncClient, headers: dict[str, str]) -> httpx.Response:
    started = await client.post(f"{URL}/withings/connect", headers=headers)
    assert started.status_code == 200, started.text
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    return await client.post(f"{URL}/withings/callback", json=query, headers=headers)


async def _withings(client: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, Any]:
    providers = (await client.get(URL, headers=headers)).json()
    return next(p for p in providers if p["provider"] == "withings")


async def _runs(client: httpx.AsyncClient, headers: dict[str, str]) -> list[dict[str, Any]]:
    response = await client.get(f"{URL}/withings/runs", headers=headers)
    assert response.status_code == 200
    return list(response.json())


async def test_every_sync_leaves_a_run_with_counts_only(
    client: httpx.AsyncClient, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    assert await _runs(client, headers) == []

    assert (await _connect(client, headers)).json()["created"] == 31
    clock.now += timedelta(minutes=5)
    early = (await client.post(f"{URL}/withings/sync", headers=headers)).json()
    clock.now += timedelta(minutes=6)
    again = (await client.post(f"{URL}/withings/sync", headers=headers)).json()

    assert early["synced"] is False  # refused by the 10-minute rule: not a run
    assert (again["synced"], again["created"], again["updated"]) == (True, 0, 1)
    assert await _runs(client, headers) == [
        {
            "started_at": "2030-06-01T18:11:00Z",
            "trigger": "manual",
            "outcome": "ok",
            "created": 0,
            "updated": 1,
            "skipped": 0,
            "error_code": None,
        },
        {
            "started_at": "2030-06-01T18:00:00Z",
            "trigger": "connect",
            "outcome": "ok",
            "created": 31,
            "updated": 0,
            "skipped": 0,
            "error_code": None,
        },
    ]
    status = await _withings(client, headers)
    assert (status["status"], status["connected"], status["last_error"]) == (
        "connected",
        True,
        None,
    )


async def test_a_failed_sync_shows_an_error_until_the_next_one_works(
    client: httpx.AsyncClient, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    clock.now += timedelta(minutes=11)
    withings.fail = ProviderError("down")

    failed = await client.post(f"{URL}/withings/sync", headers=headers)

    assert failed.status_code == 502
    status = await _withings(client, headers)
    assert (status["status"], status["connected"], status["last_error"]) == (
        "error",
        True,
        "provider_error",
    )
    run = (await _runs(client, headers))[0]
    assert (run["outcome"], run["error_code"], run["created"]) == ("failed", "provider_error", 0)

    withings.fail = None
    clock.now += timedelta(minutes=1)
    retried = await client.post(f"{URL}/withings/sync", headers=headers)  # the claim was released
    assert retried.json()["synced"] is True
    assert (await _withings(client, headers))["status"] == "connected"


async def test_a_refused_connection_asks_to_sign_in_again_and_keeps_the_history(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    clock.now += timedelta(minutes=11)
    withings.fail = ReconnectRequiredError("refused")

    refused = await client.post(f"{URL}/withings/sync", headers=headers)

    assert refused.status_code == 409
    assert refused.json()["code"] == "reconnect_required"
    status = await _withings(client, headers)
    assert (status["status"], status["connected"]) == ("needs_reauth", False)
    runs = await _runs(client, headers)
    assert [(r["trigger"], r["outcome"]) for r in runs] == [
        ("manual", "reauth"),
        ("connect", "ok"),
    ]
    database: Database = app.state.db
    async with database.session_factory() as session:
        tokens = (
            await session.execute(
                text("SELECT access_token, refresh_token FROM integrations_connections")
            )
        ).one()
    assert tuple(tokens) == ("", "")  # refused tokens are not kept

    pulls = withings.pulls
    clock.now += timedelta(minutes=11)
    again = await client.post(f"{URL}/withings/sync", headers=headers)
    assert again.status_code == 409
    assert withings.pulls == pulls  # the provider is not asked again

    withings.fail = None
    assert (await _connect(client, headers)).json()["synced"] is True
    assert (await _withings(client, headers))["status"] == "connected"
    assert len(await _runs(client, headers)) == 3


async def test_switched_off_kinds_are_not_imported_and_resuming_continues_from_the_cursor(
    client: httpx.AsyncClient, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)

    paused = await client.put(f"{URL}/withings/imports", json={"imports": []}, headers=headers)

    assert paused.status_code == 200
    assert (paused.json()["imports"], paused.json()["kinds"]) == ([], ["weights", "recovery"])
    pulls = withings.pulls
    clock.now += timedelta(minutes=11)
    nothing = (await client.post(f"{URL}/withings/sync", headers=headers)).json()
    assert (nothing["synced"], nothing["created"], nothing["updated"]) == (True, 0, 0)
    assert withings.pulls == pulls  # nothing is asked of the provider while paused

    resumed = await client.put(
        f"{URL}/withings/imports", json={"imports": ["weights"]}, headers=headers
    )
    assert resumed.json()["imports"] == ["weights"]
    clock.now += timedelta(minutes=11)
    again = (await client.post(f"{URL}/withings/sync", headers=headers)).json()
    # The provider was not asked while paused, so nothing was skipped: no re-read that would
    # bring back weigh-ins deleted in the app.
    assert withings.cursors[-1] is not None
    assert (again["created"], again["updated"]) == (0, 1)


async def test_import_choices_are_checked(
    client: httpx.AsyncClient, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    missing = await client.put(f"{URL}/withings/imports", json={"imports": []}, headers=headers)
    assert missing.status_code == 404
    await _connect(client, headers)

    wrong = await client.put(
        f"{URL}/withings/imports", json={"imports": ["workouts"]}, headers=headers
    )
    unknown = await client.put(
        f"{URL}/withings/imports", json={"imports": ["sleep"]}, headers=headers
    )

    assert wrong.status_code == 422
    assert wrong.json()["code"] == "validation_failed"
    assert unknown.status_code == 422
    assert (await _withings(client, headers))["imports"] == ["weights"]


async def _add_runs(app: FastAPI, times: list[datetime]) -> None:
    database: Database = app.state.db
    async with database.session_factory() as session:
        connection_id = (
            await session.execute(text("SELECT id FROM integrations_connections"))
        ).scalar_one()
        for at in times:
            session.add(
                SyncRun(
                    connection_id=connection_id,
                    started_at=at,
                    trigger=SyncTrigger.MANUAL,
                    outcome=SyncOutcome.OK,
                    created=0,
                    updated=0,
                    skipped=0,
                )
            )
        await session.commit()


async def test_the_history_drops_runs_older_than_90_days(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    await _add_runs(app, [NOW - timedelta(days=91), NOW - timedelta(days=89)])

    clock.now += timedelta(minutes=11)
    await client.post(f"{URL}/withings/sync", headers=headers)

    runs = await _runs(client, headers)
    assert [r["started_at"] for r in runs] == [
        "2030-06-01T18:11:00Z",
        "2030-06-01T18:00:00Z",
        "2030-03-04T18:00:00Z",
    ]


async def test_the_history_keeps_the_newest_50_runs(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    await _add_runs(app, [NOW - timedelta(hours=n + 1) for n in range(MAX_RUNS)])

    clock.now += timedelta(minutes=11)
    await client.post(f"{URL}/withings/sync", headers=headers)

    runs = await _runs(client, headers)
    assert len(runs) == MAX_RUNS
    assert runs[0]["started_at"] == "2030-06-01T18:11:00Z"
    assert runs[1]["started_at"] == "2030-06-01T18:00:00Z"
    assert runs[-1]["started_at"] == "2030-05-30T18:00:00Z"  # 48 h: the two oldest went


async def test_disconnect_revokes_and_deletes_the_history(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    withings.fail = ProviderError("down")  # revoking fails: the connection still goes

    response = await client.delete(f"{URL}/withings", headers=headers)

    assert response.status_code == 204
    assert withings.revoked == [("fake-access", None)]
    assert await _runs(client, headers) == []
    database: Database = app.state.db
    async with database.session_factory() as session:
        count = (await session.execute(select(func.count()).select_from(SyncRun))).scalar_one()
    assert count == 0
    assert (await _withings(client, headers))["status"] == "not_connected"


async def test_connecting_and_syncing_need_the_health_data_consent(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    database: Database = app.state.db
    async with database.session_factory() as session:
        await session.execute(text("DELETE FROM consent_records"))
        await session.commit()
    clock.now += timedelta(minutes=11)

    started = await client.post(f"{URL}/withings/connect", headers=headers)
    synced = await client.post(f"{URL}/withings/sync", headers=headers)

    for response in (started, synced):
        assert response.status_code == 403
        assert (response.json()["code"], response.json()["purpose"]) == (
            "consent_required",
            "health_data",
        )
    assert withings.pulls == 1  # only the first sync, before the consent was gone


async def test_the_new_endpoints_need_a_login(client: httpx.AsyncClient) -> None:
    put = await client.put(f"{URL}/withings/imports", json={"imports": []})
    get = await client.get(f"{URL}/withings/runs")
    assert (put.status_code, get.status_code) == (401, 401)


async def test_polar_connects_imports_exercises_and_is_deregistered_on_disconnect(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock
) -> None:
    fake = FakePolar(exercises=[_exercise(start_time="2030-05-30T08:30:00")])
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake.handler)) as http:
        polar = PolarClient(http, "client-id", "client-secret", REDIRECT)
        app.dependency_overrides[get_provider_clients] = lambda: {Provider.POLAR: polar}
        headers = await _athlete(client)
        started = await client.post(f"{URL}/polar/connect", headers=headers)
        state = parse_qs(urlsplit(started.json()["authorize_url"]).query)["state"][0]

        connected = await client.post(
            f"{URL}/polar/callback", json={"code": "the-code", "state": state}, headers=headers
        )
        assert connected.status_code == 200, connected.text
        assert (connected.json()["synced"], connected.json()["created"]) == (True, 1)
        workouts = (
            await client.get("/api/v1/workouts?from=2030-05-01&to=2030-06-01", headers=headers)
        ).json()
        assert [(w["source"], w["activity"]) for w in workouts] == [("polar", "trail_running")]

        response = await client.delete(f"{URL}/polar", headers=headers)

    assert response.status_code == 204
    assert fake.calls[-1] == ("DELETE", f"{API_URL}/users/10579")


async def test_a_failed_refresh_is_recorded_and_shown_and_keeps_the_account(
    client: httpx.AsyncClient, clock: Clock, withings: Scripted
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    clock.now += timedelta(hours=1)  # the fake's access token is about to expire
    withings.refresh_fail = ProviderError("down")
    pulls = withings.pulls

    failed = await client.post(f"{URL}/withings/sync", headers=headers)

    assert failed.status_code == 502
    assert withings.pulls == pulls
    status = await _withings(client, headers)
    assert (status["status"], status["connected"], status["last_error"]) == (
        "error",
        True,
        "provider_error",
    )
    run = (await _runs(client, headers))[0]
    assert (run["outcome"], run["error_code"]) == ("failed", "provider_error")

    withings.refresh_fail = None  # nothing was claimed: syncing again works at once
    assert (await client.post(f"{URL}/withings/sync", headers=headers)).json()["synced"] is True


async def _polar_connect(
    client: httpx.AsyncClient, headers: dict[str, str], code: str = "the-code"
) -> httpx.Response:
    started = await client.post(f"{URL}/polar/connect", headers=headers)
    state = parse_qs(urlsplit(started.json()["authorize_url"]).query)["state"][0]
    return await client.post(
        f"{URL}/polar/callback", json={"code": code, "state": state}, headers=headers
    )


async def test_the_stored_polar_token_is_encrypted_and_another_account_ends_the_old_one(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock
) -> None:
    fake = FakePolar(exercises=[])
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake.handler)) as http:
        polar = PolarClient(http, "client-id", "client-secret", REDIRECT)
        app.dependency_overrides[get_provider_clients] = lambda: {Provider.POLAR: polar}
        headers = await _athlete(client)
        assert (await _polar_connect(client, headers)).status_code == 200
        database: Database = app.state.db
        async with database.session_factory() as session:
            stored = (
                await session.execute(
                    text("SELECT access_token, provider_user_id FROM integrations_connections")
                )
            ).one()
        assert "polar-token" not in stored[0]
        assert stored[1] == "10579"

        fake.user_id = 20000  # the athlete signs in with another Polar account
        assert (await _polar_connect(client, headers)).status_code == 200

    assert ("DELETE", f"{API_URL}/users/10579") in fake.calls
    assert ("DELETE", f"{API_URL}/users/20000") not in fake.calls
    export = (await client.get("/api/v1/privacy/export", headers=headers)).json()
    assert export["connections"][0]["provider_user_id"] == "20000"


async def test_deleting_the_account_deregisters_polar_first(
    client: httpx.AsyncClient, app: FastAPI, clock: Clock
) -> None:
    fake = FakePolar(exercises=[], delete_status=500)  # Polar fails: the account still goes
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake.handler)) as http:
        polar = PolarClient(http, "client-id", "client-secret", REDIRECT)
        app.dependency_overrides[get_provider_clients] = lambda: {Provider.POLAR: polar}
        headers = await _athlete(client)
        await _polar_connect(client, headers)

        deleted = await client.post(
            "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
        )

    assert deleted.status_code == 204, deleted.text
    assert fake.calls[-1] == ("DELETE", f"{API_URL}/users/10579")
    database: Database = app.state.db
    async with database.session_factory() as session:
        left = (
            await session.execute(
                select(func.count()).select_from(text("integrations_connections"))
            )
        ).scalar_one()
    assert left == 0
