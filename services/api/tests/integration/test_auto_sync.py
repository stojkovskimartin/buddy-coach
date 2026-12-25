"""The automatic sync of connected accounts (ADR-0029): who, when, one at a time, and what a
failure, a crash or a second run does. The clock is the test's; it starts at the real time because
the login sessions, which tell when an athlete was last seen, use the real clock."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections import Counter
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from sqlalchemy import func, select, text

from buddy_coach.body.models import BodyWeight
from buddy_coach.core.deps import get_clock
from buddy_coach.core.logging import JsonFormatter
from buddy_coach.integrations import service as integrations_service
from buddy_coach.integrations.auto_sync import PAUSE_SECONDS, RUN_LIMIT, sync_due_accounts
from buddy_coach.integrations.clients import Pulled, PulledNights
from buddy_coach.integrations.deps import get_provider_clients
from buddy_coach.integrations.domain import (
    Provider,
    ProviderBusyError,
    ProviderError,
    ReconnectRequiredError,
)
from buddy_coach.integrations.fake import FakeClient
from buddy_coach.maintenance import sync_accounts
from tests.support import VALID_PROFILE, make_settings, register_and_login

pytestmark = pytest.mark.integration

URL = "/api/v1/integrations"
HOUR = timedelta(hours=1)


class Killed(BaseException):
    """The process ends in the middle of a sync: nothing in the code may catch it."""


class Scripted(FakeClient):
    """The fake provider; the next pulls answer as scripted, then normally."""

    def __init__(self, provider: Provider) -> None:
        super().__init__(provider, "http://localhost:5173/connections/callback")
        self.cursors: list[int | None] = []
        self.next: list[BaseException | None] = []
        self.sleep_error: Exception | None = None
        self.entered = asyncio.Event()
        self.hold: asyncio.Event | None = None

    async def pull(self, access_token: str, now: datetime, cursor: int | None) -> Pulled:
        self.cursors.append(cursor)
        self.entered.set()
        if self.hold is not None:
            await self.hold.wait()
        if self.next and (error := self.next.pop(0)) is not None:
            raise error
        return await super().pull(access_token, now, cursor)

    async def pull_recovery(self, access_token: str, now: datetime) -> PulledNights:
        if self.sleep_error is not None:
            raise self.sleep_error
        return await super().pull_recovery(access_token, now)


class Server:
    """The app, its clock and its providers, and the job as the timer starts it."""

    def __init__(self, app: FastAPI, client: httpx.AsyncClient) -> None:
        self.app = app
        self.http = client
        self.now = datetime.now(UTC)
        self.providers = {p: Scripted(p) for p in Provider}
        self.pauses: list[float] = []
        self.pause_takes = timedelta(0)
        self.configure()

    def configure(self, **settings: Any) -> None:
        """Turned on for every provider, unless the test says otherwise."""
        settings = {
            "auto_sync_hours": 6,
            "auto_sync_providers": "withings,whoop,polar",
            **settings,
        }
        self.app.state.settings = make_settings(
            database_url=self.app.state.settings.database_url,
            integrations_key=self.app.state.settings.integrations_key
            or Fernet.generate_key().decode(),
            **settings,
        )

    async def _pause(self, seconds: float) -> None:
        self.pauses.append(seconds)
        self.now += self.pause_takes

    async def run(self) -> dict[str, int] | None:
        counts: Counter[str] | None = await sync_due_accounts(
            self.app.state.settings,
            self.app.state.db,
            self.providers,
            lambda: self.now,
            self._pause,
        )
        return None if counts is None else dict(counts)

    async def athlete(self, name: str, *providers: Provider) -> dict[str, str]:
        headers = await register_and_login(self.http, f"{name}@example.com")
        saved = await self.http.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
        assert saved.status_code == 200
        for provider in providers:
            started = await self.http.post(f"{URL}/{provider}/connect", headers=headers)
            query = parse_qs(urlsplit(started.json()["authorize_url"]).query)
            done = await self.http.post(
                f"{URL}/{provider}/callback",
                json={k: v[0] for k, v in query.items()},
                headers=headers,
            )
            assert done.json()["synced"] is True, done.text
            self.providers[provider].cursors.clear()
        return headers

    async def runs(self, headers: dict[str, str], provider: Provider) -> list[tuple[str, str]]:
        """Trigger and outcome (or error code) of the syncs, newest first."""
        response = await self.http.get(f"{URL}/{provider}/runs", headers=headers)
        return [(r["trigger"], r["error_code"] or r["outcome"]) for r in response.json()]

    async def execute(self, statement: str) -> None:
        async with self.app.state.db.engine.begin() as connection:
            await connection.execute(text(statement))


@pytest.fixture
def server(app: FastAPI, client: httpx.AsyncClient) -> Iterator[Server]:
    server = Server(app, client)
    app.dependency_overrides[get_clock] = lambda: lambda: server.now
    app.dependency_overrides[get_provider_clients] = lambda: server.providers
    yield server
    app.dependency_overrides.clear()


async def test_an_account_syncs_by_itself_once_per_interval(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)

    server.now += 5 * HOUR
    assert await server.run() == {"not_due": 1}
    server.now += HOUR
    assert await server.run() == {"synced": 1}
    assert await server.run() == {"not_due": 1}

    assert await server.runs(headers, Provider.WHOOP) == [("auto", "ok"), ("connect", "ok")]
    assert len(server.providers[Provider.WHOOP].cursors) == 1


async def test_the_interval_is_the_owners(server: Server) -> None:
    await server.athlete("a", Provider.WHOOP)
    server.configure(auto_sync_hours=2)
    server.now += 2 * HOUR
    assert await server.run() == {"synced": 1}


async def test_only_the_providers_the_owner_allows(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP, Provider.WITHINGS)
    server.configure(auto_sync_providers="whoop")
    server.now += 6 * HOUR

    assert await server.run() == {"synced": 1}

    assert server.providers[Provider.WITHINGS].cursors == []
    listed = (await server.http.get(URL, headers=headers)).json()
    assert {p["provider"]: p["auto_sync"] for p in listed} == {
        "whoop": {"every_hours": 6, "active_days": 14},
        "withings": None,
        "polar": None,
    }


async def test_the_off_switch(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    server.configure(auto_sync_hours=0)
    server.now += 24 * HOUR

    report = await sync_accounts(server.app.state.settings, server.app.state.db, lambda: server.now)
    assert report == ("turned off (BUDDY_AUTO_SYNC_HOURS=0)", True)
    assert await server.run() == {}
    listed = (await server.http.get(URL, headers=headers)).json()
    assert [p["auto_sync"] for p in listed] == [None, None, None]
    synced = await server.http.post(f"{URL}/whoop/sync", headers=headers)
    assert synced.json()["synced"] is True


@pytest.mark.parametrize(
    ("provider", "days"), [(Provider.WITHINGS, 3), (Provider.WHOOP, 14), (Provider.POLAR, 14)]
)
async def test_athletes_not_seen_lately_are_left_alone(
    server: Server, provider: Provider, days: int
) -> None:
    headers = await server.athlete("a", provider)
    seen = server.now  # the login, a moment after the server's clock started
    server.now = seen + timedelta(days=days, minutes=5)
    assert await server.run() == {"not_due": 1}
    assert server.providers[provider].cursors == []

    server.now = seen + timedelta(days=days) - timedelta(minutes=5)
    assert await server.run() == {"synced": 1}

    server.now = seen + timedelta(days=60)
    manual = await server.http.post(f"{URL}/{provider}/sync", headers=headers)
    assert manual.json()["synced"] is True


async def test_using_the_app_again_starts_it_again(server: Server) -> None:
    await server.athlete("a", Provider.WITHINGS)
    server.now += timedelta(days=5)
    assert await server.run() == {"not_due": 1}
    # A refresh of the login four days later.
    await server.execute(
        "UPDATE identity_refresh_tokens SET expires_at = expires_at + interval '4 days'"
    )
    assert await server.run() == {"synced": 1}


async def test_a_blocked_account_is_left_alone(server: Server) -> None:
    await server.athlete("a", Provider.WHOOP)
    server.now += 6 * HOUR
    await server.execute("UPDATE identity_users SET is_active = false")
    assert await server.run() == {"not_due": 1}


async def test_without_the_current_consent_nothing_is_asked(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    server.now += 6 * HOUR
    await server.http.put(
        "/api/v1/privacy/consents/health_data", json={"granted": False}, headers=headers
    )
    assert await server.run() == {"not_due": 1}

    await server.execute("UPDATE consent_records SET granted = true, purpose_version = 1")
    assert await server.run() == {"not_due": 1}  # an older text does not count
    assert server.providers[Provider.WHOOP].cursors == []


async def test_what_to_import_is_respected(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    server.now += 6 * HOUR
    url = f"{URL}/whoop/imports"
    await server.http.put(url, json={"imports": []}, headers=headers)
    assert await server.run() == {"not_due": 1}
    # Sleep alone, which this sign-in does not cover: the hub asks to sign in again.
    await server.http.put(url, json={"imports": ["recovery"]}, headers=headers)
    assert await server.run() == {"not_due": 1}
    assert await server.runs(headers, Provider.WHOOP) == [("connect", "ok")]


async def test_a_refused_account_is_marked_once_and_then_skipped(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    server.providers[Provider.WHOOP].next = [ReconnectRequiredError("no")]
    server.now += 6 * HOUR

    assert await server.run() == {"reconnect_required": 1}
    server.now += 48 * HOUR
    assert await server.run() == {}

    listed = (await server.http.get(URL, headers=headers)).json()
    assert next(p["status"] for p in listed if p["provider"] == "whoop") == "needs_reauth"


async def test_after_errors_it_waits_longer_and_sync_now_still_works(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    whoop = server.providers[Provider.WHOOP]
    whoop.next = [ProviderError("down"), ProviderError("down"), None]
    server.now += 6 * HOUR

    assert await server.run() == {"provider_error": 1}
    server.now += HOUR / 2
    assert await server.run() == {"not_due": 1}
    server.now += HOUR / 2
    assert await server.run() == {"provider_error": 1}
    server.now += HOUR
    assert await server.run() == {"not_due": 1}  # two failures: two hours

    manual = await server.http.post(f"{URL}/whoop/sync", headers=headers)
    assert manual.json()["synced"] is True
    server.now += 2 * HOUR
    assert await server.run() == {"not_due": 1}  # the interval again
    server.now += 4 * HOUR
    assert await server.run() == {"synced": 1}


async def test_a_failing_account_does_not_stop_the_others(server: Server) -> None:
    for name in ("a", "b", "c"):
        await server.athlete(name, Provider.WHOOP)
    server.providers[Provider.WHOOP].next = [ProviderError("down"), RuntimeError("bug"), None]
    server.now += 6 * HOUR

    assert await server.run() == {"provider_error": 1, "internal_error": 1, "synced": 1}
    assert server.pauses == [PAUSE_SECONDS] * 3


async def test_an_account_that_hangs_is_given_up(
    server: Server, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    await server.athlete("b", Provider.POLAR)
    server.providers[Provider.WHOOP].hold = asyncio.Event()  # never set
    server.now += 6 * HOUR
    monkeypatch.setattr(integrations_service, "AUTO_CALL_LIMIT", timedelta(0))

    assert await server.run() == {"provider_error": 1, "synced": 1}
    assert (await server.runs(headers, Provider.WHOOP))[0] == ("auto", "provider_error")


async def test_two_runs_never_work_at_once(server: Server) -> None:
    await server.athlete("a", Provider.WHOOP)
    whoop = server.providers[Provider.WHOOP]
    whoop.hold = asyncio.Event()
    whoop.entered.clear()
    server.now += 6 * HOUR

    first = asyncio.create_task(server.run())
    await whoop.entered.wait()
    assert await server.run() is None
    whoop.hold.set()

    assert await first == {"synced": 1}
    assert len(whoop.cursors) == 1
    assert await server.run() == {"not_due": 1}  # the lock is free again


async def test_sync_now_during_the_automatic_sync_reads_nothing_twice(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    whoop = server.providers[Provider.WHOOP]
    whoop.hold = asyncio.Event()
    whoop.entered.clear()
    server.now += 6 * HOUR

    automatic = asyncio.create_task(server.run())
    await whoop.entered.wait()
    manual = await server.http.post(f"{URL}/whoop/sync", headers=headers)
    whoop.hold.set()

    assert manual.json()["synced"] is False
    assert await automatic == {"synced": 1}
    assert len(whoop.cursors) == 1


async def test_the_automatic_sync_leaves_a_running_sync_now_alone(server: Server) -> None:
    headers = await server.athlete("a", Provider.WHOOP)
    whoop = server.providers[Provider.WHOOP]
    whoop.hold = asyncio.Event()
    whoop.entered.clear()
    server.now += 6 * HOUR

    manual = asyncio.create_task(server.http.post(f"{URL}/whoop/sync", headers=headers))
    await whoop.entered.wait()
    assert await server.run() == {"not_due": 1}
    whoop.hold.set()

    assert (await manual).json()["synced"] is True
    assert len(whoop.cursors) == 1


async def test_a_crash_loses_nothing_and_repeats_nothing(server: Server) -> None:
    headers = await server.athlete("a", Provider.WITHINGS)
    withings = server.providers[Provider.WITHINGS]

    async def weights() -> int:
        async with server.app.state.db.session_factory() as session:
            return int(await session.scalar(select(func.count()).select_from(BodyWeight)) or 0)

    before = await weights()
    withings.next = [Killed()]
    server.now += 30 * HOUR
    with pytest.raises(Killed):
        await server.run()
    assert await server.runs(headers, Provider.WITHINGS) == [("connect", "ok")]

    server.now += HOUR
    assert await server.run() == {"synced": 1}  # the lock went with the crashed run

    assert withings.cursors[0] == withings.cursors[1]  # from the same place
    after = await weights()
    assert before < after <= before + 2  # the days since, each once
    assert await server.run() == {"not_due": 1}


async def test_a_run_ends_in_time_and_the_next_one_goes_on(server: Server) -> None:
    for name in ("a", "b", "c"):
        await server.athlete(name, Provider.WHOOP)
    server.now += 6 * HOUR
    server.pause_takes = RUN_LIMIT / 2

    assert await server.run() == {"synced": 2, "left": 1}
    assert await server.run() == {"synced": 1, "not_due": 2}


async def test_a_provider_that_wants_fewer_requests_is_left_alone(server: Server) -> None:
    for name in ("a", "b"):
        await server.athlete(name, Provider.WHOOP)
    await server.athlete("c", Provider.POLAR)
    server.providers[Provider.WHOOP].next = [ProviderBusyError("429")]
    server.now += 6 * HOUR

    assert await server.run() == {"provider_error": 1, "left": 1, "synced": 1}
    assert len(server.providers[Provider.WHOOP].cursors) == 1


async def test_too_many_requests_for_sleep_alone_counts_too(server: Server) -> None:
    headers = await server.athlete("a", Provider.POLAR)
    imports = {"imports": ["workouts", "recovery"]}
    await server.http.put(f"{URL}/polar/imports", json=imports, headers=headers)
    server.providers[Provider.POLAR].sleep_error = ProviderBusyError("429")
    server.now += timedelta(minutes=1)  # so that this account, synced longest ago, comes first
    await server.athlete("b", Provider.POLAR)
    server.now += 6 * HOUR

    assert await server.run() == {"provider_error": 1, "left": 1}
    assert (await server.runs(headers, Provider.POLAR))[0] == ("auto", "recovery_failed")


async def test_failing_sleep_does_not_slow_down_the_rest(server: Server) -> None:
    headers = await server.athlete("a", Provider.POLAR)
    imports = {"imports": ["workouts", "recovery"]}
    await server.http.put(f"{URL}/polar/imports", json=imports, headers=headers)
    server.providers[Provider.POLAR].sleep_error = ProviderError("down")

    for _ in range(5):
        server.now += 6 * HOUR
        assert await server.run() == {"synced": 1}
    assert (await server.runs(headers, Provider.POLAR))[0] == ("auto", "recovery_failed")


async def test_a_failed_account_goes_behind_the_ones_still_waiting(server: Server) -> None:
    await server.athlete("a", Provider.POLAR)
    server.now += timedelta(minutes=1)
    await server.athlete("b", Provider.WHOOP)
    server.providers[Provider.POLAR].next = [ProviderError("down")]
    server.pause_takes = RUN_LIMIT  # one account per run
    server.now += 6 * HOUR

    assert await server.run() == {"provider_error": 1, "left": 1}
    server.now += HOUR
    assert await server.run() == {"synced": 1, "left": 1}
    assert len(server.providers[Provider.WHOOP].cursors) == 1


async def test_the_report_and_the_log_name_no_account_and_no_data(
    server: Server, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    await server.athlete("a", Provider.WHOOP)
    await server.athlete("b", Provider.WHOOP)
    server.providers[Provider.WHOOP].next = [RuntimeError(f"weight 81.5 of {uuid.uuid4()}")]
    server.now += 6 * HOUR
    monkeypatch.setattr(
        "buddy_coach.maintenance.build_provider_clients", lambda *_: server.providers
    )
    monkeypatch.setattr("buddy_coach.integrations.auto_sync.PAUSE_SECONDS", 0)
    caplog.clear()

    report, ok = await sync_accounts(
        server.app.state.settings, server.app.state.db, lambda: server.now
    )

    assert (report, ok) == ("1 internal_error, 1 synced", False)
    [record] = [r for r in caplog.records if r.name.startswith("buddy_coach")]
    line = json.loads(JsonFormatter().format(record))
    assert line.pop("ts")
    assert line == {
        "level": "ERROR",
        "logger": "buddy_coach.integrations.auto_sync",
        "msg": "auto_sync_failed",
        "error": "RuntimeError",
    }
