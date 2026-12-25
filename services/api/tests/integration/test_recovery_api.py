"""Device sleep and recovery end to end: the phone's import, the hub's choice, the check-in."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from collections.abc import Awaitable, Callable, Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core.deps import get_clock
from buddy_coach.integrations.clients import PulledNights, Tokens
from buddy_coach.integrations.deps import get_provider_clients
from buddy_coach.integrations.domain import (
    RECOVERY_WINDOW,
    Provider,
    ProviderError,
    RecoveryNotAllowedError,
)
from buddy_coach.integrations.fake import FakeClient
from buddy_coach.integrations.service import STATE_AUDIENCE
from buddy_coach.maintenance import purge_attempts, purge_recovery_days
from buddy_coach.recovery.domain import Night
from tests.support import VALID_PROFILE, make_settings, register_and_login

pytestmark = pytest.mark.integration

API = "/api/v1"
URL = f"{API}/integrations"
REDIRECT = "http://localhost:5173/connections/callback"
NOW = datetime(2030, 6, 1, 6, 0, tzinfo=UTC)
TODAY = date(2030, 6, 1)
GOOD = {"sleep_quality": 5, "soreness": 5, "mood": 5}


class Clock:
    def __init__(self) -> None:
        self.now = NOW

    def __call__(self) -> datetime:
        return self.now


class Watch(FakeClient):
    """A provider whose nights the test decides."""

    def __init__(self, provider: Provider) -> None:
        super().__init__(provider, REDIRECT)
        self.nights: list[Night] = [_night()]
        self.fail: Exception | None = None
        self.asked: list[bool] = []
        self.recovery_pulls = 0
        self.cursors: list[int | None] = []
        self.meanwhile: Callable[[], Awaitable[None]] | None = None
        """Runs once while the workouts are being read, which then fail."""
        self.overlap: asyncio.Task[httpx.Response] | None = None
        self.hold_sleep = False
        """Reading the sleep waits for `release_sleep` and then fails."""
        self.sleep_asked, self.release_sleep = asyncio.Event(), asyncio.Event()

    def authorize_url(self, state: str, *, recovery: bool = False) -> str:
        self.asked.append(recovery)
        return super().authorize_url(state, recovery=recovery)

    async def pull(self, access_token: str, now: datetime, cursor: int | None) -> Any:
        self.cursors.append(cursor)
        if self.meanwhile is not None:
            meanwhile, self.meanwhile = self.meanwhile, None
            await meanwhile()
            raise ProviderError("The service is down.")
        return await super().pull(access_token, now, cursor)

    async def pull_recovery(self, access_token: str, now: datetime) -> PulledNights:
        self.recovery_pulls += 1
        if self.hold_sleep:
            self.sleep_asked.set()
            await self.release_sleep.wait()
            raise ProviderError("The service is down.")
        if self.fail is not None:
            raise self.fail
        return PulledNights(since=now - RECOVERY_WINDOW, nights=self.nights)


def _night(days_ago: int = 0, sleep: float = 438, hrv: float = 62, rhr: float = 48) -> Night:
    return Night(NOW - timedelta(days=days_ago), None, sleep, hrv, rhr)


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
def watch(app: FastAPI, clock: Clock) -> Watch:
    client = Watch(Provider.WHOOP)
    app.dependency_overrides[get_provider_clients] = lambda: {Provider.WHOOP: client}
    return client


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    profile = await client.put(f"{API}/profile", json=VALID_PROFILE, headers=headers)
    assert profile.status_code == 200
    return headers


async def _connect(
    client: httpx.AsyncClient, headers: dict[str, str], choice: dict[str, bool] | None = None
) -> dict[str, Any]:
    """Without a ``choice`` no body is sent, as by a web app from before it."""
    started = await client.post(f"{URL}/whoop/connect", json=choice, headers=headers)
    assert started.status_code == 200, started.text
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    response = await client.post(f"{URL}/whoop/callback", json=query, headers=headers)
    assert response.status_code == 200, response.text
    return dict(response.json())


async def _choose(client: httpx.AsyncClient, headers: dict[str, str], *kinds: str) -> Any:
    body = {"imports": kinds}
    response = await client.put(f"{URL}/whoop/imports", json=body, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def _sync(client: httpx.AsyncClient, headers: dict[str, str], clock: Clock) -> Any:
    clock.now += timedelta(minutes=11)
    return (await client.post(f"{URL}/whoop/sync", headers=headers)).json()


async def _whoop(client: httpx.AsyncClient, headers: dict[str, str]) -> Any:
    listed = (await client.get(URL, headers=headers)).json()
    return next(p for p in listed if p["provider"] == "whoop")


async def _offered(client: httpx.AsyncClient, headers: dict[str, str], day: date = TODAY) -> Any:
    response = await client.get(
        f"{API}/checkins/device-values", params={"day": day.isoformat()}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


async def _import(
    client: httpx.AsyncClient, headers: dict[str, str], source: str, *nights: dict[str, Any]
) -> httpx.Response:
    return await client.post(
        f"{API}/recovery/import", json={"source": source, "nights": nights}, headers=headers
    )


async def _connected_with_recovery(client: httpx.AsyncClient, clock: Clock) -> dict[str, str]:
    headers = await _athlete(client)
    await _connect(client, headers)
    await _choose(client, headers, "workouts", "recovery")
    await _connect(client, headers)
    return headers


async def test_recovery_is_off_until_chosen_and_needs_a_new_sign_in(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    listed = await _whoop(client, headers)
    assert (listed["kinds"], listed["imports"]) == (["workouts", "recovery"], ["workouts"])
    assert (watch.asked, watch.recovery_pulls) == ([False], 0)

    chosen = await _choose(client, headers, "workouts", "recovery")
    assert (chosen["imports"], chosen["needs_permission"]) == (
        ["workouts", "recovery"],
        ["recovery"],
    )
    await _sync(client, headers, clock)
    assert watch.recovery_pulls == 0  # not asked without the permission
    assert (await _offered(client, headers))["sleep_hours"] is None

    await _connect(client, headers)
    assert watch.asked == [False, True]
    assert (await _whoop(client, headers))["needs_permission"] == []
    assert await _offered(client, headers) == {
        "day": "2030-06-01",
        "sleep_hours": {"value": 7.3, "source": "whoop"},
        "hrv_ms": {"value": 62.0, "source": "whoop"},
        "resting_hr": {"value": 48.0, "source": "whoop"},
    }


async def test_recovery_chosen_before_connecting_needs_only_one_sign_in(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    connected = await _connect(client, headers, {"recovery": True})
    assert (watch.asked, watch.recovery_pulls, connected["missing"]) == ([True], 1, [])
    listed = await _whoop(client, headers)
    assert (listed["imports"], listed["needs_permission"]) == (["workouts", "recovery"], [])
    assert (await _offered(client, headers))["sleep_hours"] == {"value": 7.3, "source": "whoop"}


async def test_recovery_chosen_before_connecting_but_not_allowed_there_asks_again(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    async def exchange(code: str, now: datetime) -> Tokens:
        return Tokens("a", "r", now + timedelta(hours=1), scopes=frozenset({"read:workout"}))

    watch.exchange = exchange  # type: ignore[method-assign]
    headers = await _athlete(client)
    assert (await _connect(client, headers, {"recovery": True}))["synced"] is True
    assert (len(watch.cursors), watch.recovery_pulls) == (1, 0)  # only the workouts were read
    listed = await _whoop(client, headers)
    assert (listed["status"], listed["imports"], listed["needs_permission"]) == (
        "connected",
        ["workouts", "recovery"],
        ["recovery"],
    )


async def test_withdrawing_consent_between_connect_and_callback_refuses_connection(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    started = await client.post(f"{URL}/whoop/connect", json={"recovery": True}, headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    await client.put(
        f"{API}/privacy/consents/health_data", json={"granted": False}, headers=headers
    )

    callback = await client.post(f"{URL}/whoop/callback", json=query, headers=headers)
    assert callback.status_code == 403
    assert callback.json()["code"] == "consent_required"
    assert (await _whoop(client, headers))["status"] == "not_connected"
    assert watch.recovery_pulls == 0


async def test_the_callback_cannot_choose_recovery(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    """Only the signed state counts: what else the callback names is ignored, a changed state and
    one of another athlete are refused."""
    headers = await _athlete(client)
    started = await client.post(f"{URL}/whoop/connect", json={"recovery": False}, headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    head, claims, signature = query["state"].split(".")
    payload = json.loads(base64.urlsafe_b64decode(claims + "=" * (-len(claims) % 4)))
    assert payload["recovery"] is False
    payload["recovery"] = True
    changed = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    forged = {**query, "state": f"{head}.{changed}.{signature}"}
    assert (
        await client.post(f"{URL}/whoop/callback", json=forged, headers=headers)
    ).status_code == 422

    other = await _athlete(client, "other@example.com")
    theirs = await client.post(f"{URL}/whoop/connect", json={"recovery": True}, headers=other)
    state = parse_qs(urlsplit(theirs.json()["authorize_url"]).query)["state"][0]
    foreign = await client.post(
        f"{URL}/whoop/callback", json={**query, "state": state}, headers=headers
    )
    assert foreign.status_code == 422
    assert (await _whoop(client, headers))["status"] == "not_connected"

    done = await client.post(
        f"{URL}/whoop/callback", json={**query, "recovery": True}, headers=headers
    )
    assert done.status_code == 200
    assert (await _whoop(client, headers))["imports"] == ["workouts"]
    assert watch.recovery_pulls == 0


async def test_a_connected_account_keeps_its_choice_when_signing_in_again(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    await _connect(client, headers, {"recovery": True})
    assert (await _whoop(client, headers))["imports"] == ["workouts"]
    await _choose(client, headers, "workouts", "recovery")
    await _connect(client, headers, {"recovery": False})
    assert (await _whoop(client, headers))["imports"] == ["workouts", "recovery"]
    assert watch.asked == [False, False, True]


async def test_a_sign_in_that_did_not_allow_recovery_keeps_asking(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    watch.fail = RecoveryNotAllowedError("not allowed")
    synced = await _sync(client, headers, clock)
    assert synced["synced"] is True  # the workouts came in
    listed = await _whoop(client, headers)
    assert (listed["status"], listed["needs_permission"]) == ("connected", ["recovery"])


async def test_nothing_is_submitted_and_the_athletes_value_wins(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    assert (await client.get(f"{API}/checkins/today", headers=headers)).status_code == 404

    saved = await client.put(
        f"{API}/checkins/today",
        json={
            **GOOD,
            "sleep_hours": 6.5,
            "sleep_hours_source": None,
            "hrv_ms": 62,
            "resting_hr": 48,
        },
        headers=headers,
    )
    body = saved.json()
    assert (body["sleep_hours"], body["sleep_hours_source"]) == (6.5, None)
    assert (body["hrv_source"], body["hrv_method"], body["resting_hr_source"]) == (
        "whoop",
        "rmssd",
        "whoop",
    )

    watch.nights = [_night(sleep=500, hrv=70, rhr=44)]  # WHOOP rescored the night
    await _sync(client, headers, clock)
    assert (await _offered(client, headers))["hrv_ms"]["value"] == 70
    assert (await client.get(f"{API}/checkins/today", headers=headers)).json() == body

    # The phone app edits without the two fields: they stay.
    edited = await client.put(f"{API}/checkins/{TODAY}", json={**GOOD, "mood": 3}, headers=headers)
    assert (edited.json()["hrv_ms"], edited.json()["hrv_source"]) == (62, "whoop")
    cleared = await client.put(
        f"{API}/checkins/{TODAY}", json={**GOOD, "hrv_ms": None}, headers=headers
    )
    assert (cleared.json()["hrv_ms"], cleared.json()["hrv_method"]) == (None, None)


async def test_a_sync_follows_corrections_and_deletions_and_counts_only_changes(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    await _choose(client, headers, "recovery")
    watch.nights = [_night(n) for n in range(3)]
    assert (await _connect(client, headers))["created"] == 3
    assert (await _sync(client, headers, clock))["updated"] == 0

    watch.nights = [_night(0), _night(1, sleep=300)]
    synced = await _sync(client, headers, clock)

    assert (synced["created"], synced["updated"]) == (0, 1)
    yesterday = await _offered(client, headers, TODAY - timedelta(days=1))
    assert yesterday["sleep_hours"]["value"] == 5
    gone = await _offered(client, headers, TODAY - timedelta(days=2))
    assert gone["sleep_hours"] is None


async def test_choosing_recovery_does_not_read_the_workouts_again(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    await _connect(client, headers)
    await _choose(client, headers, "workouts", "recovery")
    await _sync(client, headers, clock)
    assert watch.cursors[-1] is not None


@pytest.mark.parametrize(("account", "goes_on"), [("77", True), ("78", False), (None, False)])
async def test_the_second_sign_in_goes_on_only_for_the_same_account(
    client: httpx.AsyncClient, clock: Clock, watch: Watch, account: str | None, goes_on: bool
) -> None:
    """Reading everything again would bring back weigh-ins deleted in the app."""
    ids = iter(["77", account])

    async def exchange(code: str, now: datetime) -> Tokens:
        return Tokens("a", "r", now + timedelta(hours=1), provider_user_id=next(ids))

    watch.exchange = exchange  # type: ignore[method-assign]
    headers = await _athlete(client)
    await _connect(client, headers)
    await _choose(client, headers, "workouts", "recovery")
    await _connect(client, headers)
    assert (watch.cursors[-1] is not None) is goes_on


@pytest.mark.parametrize("how", ["switch off", "disconnect"])
async def test_switching_off_or_disconnecting_deletes_the_device_values_only(
    client: httpx.AsyncClient, clock: Clock, watch: Watch, how: str
) -> None:
    headers = await _connected_with_recovery(client, clock)
    phone = {"ended_at": NOW.isoformat(), "sleep_min": 400}
    await _import(client, headers, "apple_health", phone)
    body = {**GOOD, "sleep_hours": 7.3}
    await client.put(f"{API}/checkins/today", json=body, headers=headers)

    if how == "disconnect":
        assert (await client.delete(f"{URL}/whoop", headers=headers)).status_code == 204
    else:
        await _choose(client, headers, "workouts")

    offered = await _offered(client, headers)
    assert offered["sleep_hours"] == {"value": 6.7, "source": "apple_health"}
    assert offered["hrv_ms"] is None
    saved = (await client.get(f"{API}/checkins/today", headers=headers)).json()
    assert (saved["sleep_hours"], saved["sleep_hours_source"]) == (7.3, "whoop")


async def test_nights_read_while_the_athlete_switches_them_off_are_not_stored(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    original = watch.pull_recovery

    async def slow(access_token: str, now: datetime) -> PulledNights:
        await _choose(client, headers, "workouts")
        return await original(access_token, now)

    watch.pull_recovery = slow  # type: ignore[method-assign]
    assert (await _sync(client, headers, clock))["synced"] is True
    assert (await _offered(client, headers))["sleep_hours"] is None


@pytest.mark.parametrize("error", [ProviderError("down"), RecoveryNotAllowedError("no")])
async def test_a_failed_sleep_keeps_what_the_others_brought_and_reads_it_only_once(
    client: httpx.AsyncClient, clock: Clock, watch: Watch, error: Exception
) -> None:
    headers = await _connected_with_recovery(client, clock)
    watch.fail = error

    first = await _sync(client, headers, clock)
    at = int(clock.now.timestamp())
    await _sync(client, headers, clock)

    assert first["synced"] is True
    assert watch.cursors[-1] == at  # saved by the sync whose sleep failed


async def test_a_failed_sleep_is_said_and_shown_in_the_history(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    watch.fail = ProviderError("down")
    synced = await _sync(client, headers, clock)
    assert (synced["synced"], synced["missing"]) == (True, ["recovery"])
    listed = await _whoop(client, headers)
    assert (listed["status"], listed["last_error"]) == ("error", "recovery_failed")
    run = (await client.get(f"{URL}/whoop/runs", headers=headers)).json()[0]
    assert (run["outcome"], run["error_code"]) == ("failed", "recovery_failed")

    watch.fail = None
    again = await _sync(client, headers, clock)
    assert again["missing"] == []
    assert (await _whoop(client, headers))["status"] == "connected"


async def test_a_failed_sleep_is_an_error_when_nothing_else_was_chosen(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    await _choose(client, headers, "recovery")
    watch.fail = ProviderError("down")
    clock.now += timedelta(minutes=11)
    assert (await client.post(f"{URL}/whoop/sync", headers=headers)).status_code == 502


async def _save(client: httpx.AsyncClient, headers: dict[str, str], **values: Any) -> Any:
    response = await client.put(f"{API}/checkins/{TODAY}", json={**GOOD, **values}, headers=headers)
    assert response.status_code in (200, 201), response.text
    return response.json()


@pytest.mark.parametrize("change", ["corrected", "gone", "switched off"])
async def test_a_value_shown_from_a_device_stays_one_when_the_offer_has_changed(
    client: httpx.AsyncClient, clock: Clock, watch: Watch, change: str
) -> None:
    headers = await _connected_with_recovery(client, clock)
    await _save(client, headers, hrv_ms=62, hrv_source="whoop")  # so WHOOP is known for good
    if change == "switched off":
        await _choose(client, headers, "workouts")
    else:
        watch.nights = [_night(sleep=300, hrv=80, rhr=60)] if change == "corrected" else []
        await _sync(client, headers, clock)

    saved = await _save(client, headers, sleep_hours=7.3, sleep_hours_source="whoop")

    assert (saved["sleep_hours"], saved["sleep_hours_source"]) == (7.3, "whoop")


async def test_a_source_the_athlete_never_had_counts_as_some_device(
    client: httpx.AsyncClient, clock: Clock
) -> None:
    headers = await _athlete(client)
    saved = await _save(client, headers, resting_hr=50, resting_hr_source="polar")
    assert saved["resting_hr_source"] == "device"


async def test_an_older_app_that_names_no_source_is_not_believed_to_be_typed(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    assert (await _save(client, headers, sleep_hours=8))["sleep_hours_source"] is None
    await _connect(client, headers)
    await _choose(client, headers, "recovery")
    await _connect(client, headers)
    assert (await _save(client, headers, sleep_hours=6))["sleep_hours_source"] == "device"
    said = await _save(client, headers, sleep_hours=6.5, sleep_hours_source=None)
    assert said["sleep_hours_source"] is None


async def test_a_kind_just_chosen_is_read_at_once_but_only_once(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    await _choose(client, headers, "workouts")
    assert (await _sync(client, headers, clock))["synced"] is True
    read = (len(watch.cursors), watch.recovery_pulls)

    async def sync_now() -> httpx.Response:
        clock.now += timedelta(seconds=30)
        return await client.post(f"{URL}/whoop/sync", headers=headers)

    assert (await sync_now()).json()["synced"] is False
    await _choose(client, headers, "workouts", "recovery")
    watch.fail = ProviderError("The service is down.")
    assert (await sync_now()).status_code == 502
    watch.fail = None
    assert (await sync_now()).json()["synced"] is True  # a failed read does not count
    assert (await _offered(client, headers))["sleep_hours"] is not None
    # The workouts were read a minute ago, so they are not asked for again.
    assert (len(watch.cursors), watch.recovery_pulls) == (read[0], read[1] + 2)

    for kinds in (["recovery"], ["workouts"], ["workouts", "recovery"]):  # off and on again
        await _choose(client, headers, *kinds)
        assert (await sync_now()).json()["synced"] is False
    assert (len(watch.cursors), watch.recovery_pulls) == (read[0], read[1] + 2)
    assert (await _sync(client, headers, clock))["synced"] is True
    assert (len(watch.cursors), watch.recovery_pulls) == (read[0] + 1, read[1] + 3)


async def test_a_failed_sync_leaves_the_claim_of_another_one(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    await _choose(client, headers, "workouts")
    clock.now += timedelta(minutes=11)

    async def sleep_is_chosen_and_read() -> None:
        clock.now += timedelta(seconds=5)
        await _choose(client, headers, "workouts", "recovery")
        assert (await client.post(f"{URL}/whoop/sync", headers=headers)).json()["synced"] is True

    watch.meanwhile = sleep_is_chosen_and_read
    assert (await client.post(f"{URL}/whoop/sync", headers=headers)).status_code == 502
    pulls = watch.recovery_pulls

    clock.now += timedelta(seconds=5)
    again = await client.post(f"{URL}/whoop/sync", headers=headers)
    assert again.json()["synced"] is True  # the failed workouts
    assert watch.recovery_pulls == pulls  # not the sleep read ten seconds ago


async def test_two_overlapping_syncs_that_both_fail_leave_no_claim(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    await _choose(client, headers, "workouts")
    clock.now += timedelta(minutes=11)

    async def sleep_fails_after_the_workouts() -> None:
        clock.now += timedelta(seconds=5)
        await _choose(client, headers, "workouts", "recovery")
        watch.overlap = asyncio.create_task(client.post(f"{URL}/whoop/sync", headers=headers))
        await watch.sleep_asked.wait()  # it claimed its kind and waits

    watch.hold_sleep = True
    watch.meanwhile = sleep_fails_after_the_workouts
    assert (await client.post(f"{URL}/whoop/sync", headers=headers)).status_code == 502
    watch.release_sleep.set()
    assert watch.overlap is not None
    assert (await watch.overlap).status_code == 502

    watch.hold_sleep = False
    read = (len(watch.cursors), watch.recovery_pulls)
    clock.now += timedelta(seconds=5)
    again = await client.post(f"{URL}/whoop/sync", headers=headers)
    assert again.json()["synced"] is True
    assert (len(watch.cursors), watch.recovery_pulls) == (read[0] + 1, read[1] + 1)


async def test_the_first_check_in_with_another_device_says_so_once(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    watch.nights = [_night(n) for n in range(3)]
    await _sync(client, headers, clock)

    async def save(days_ago: int, **values: Any) -> list[str]:
        day = TODAY - timedelta(days=days_ago)
        body = {**GOOD, "resting_hr": 48, **values}
        response = await client.put(f"{API}/checkins/{day}", json=body, headers=headers)
        named = response.json()["new_baseline_values"]
        assert response.json()["new_baseline"] is bool(named)
        return list(named)

    assert await save(3, resting_hr_source=None) == []  # the first value ever
    assert await save(2, resting_hr_source="whoop") == ["resting_hr"]
    assert await save(1, resting_hr_source="whoop") == []
    assert await save(0, resting_hr=51, resting_hr_source=None) == []  # typed in for once


async def test_the_phone_sends_day_values_with_their_method(
    client: httpx.AsyncClient, clock: Clock
) -> None:
    headers = await _athlete(client)
    wake = datetime(2030, 5, 31, 22, 30, tzinfo=UTC)  # 1 June, 00:30 in Zurich
    night = {"ended_at": wake.isoformat(), "sleep_min": 420, "hrv_ms": 45, "hrv_method": "sdnn"}

    first = await _import(client, headers, "apple_health", night)
    assert first.json() == {"created": 1, "updated": 0, "skipped": 0}
    assert (await _import(client, headers, "apple_health", night)).json()["updated"] == 0
    rhr = {"ended_at": NOW.isoformat(), "resting_hr": 53}
    assert (await _import(client, headers, "apple_health", rhr)).json()["updated"] == 1

    offered = await _offered(client, headers)
    assert offered["sleep_hours"]["value"] == 7  # kept: the second call did not say
    assert (offered["hrv_ms"]["value"], offered["resting_hr"]["value"]) == (45, 53)
    saved = await client.put(f"{API}/checkins/today", json={**GOOD, "hrv_ms": 45}, headers=headers)
    assert (saved.json()["hrv_source"], saved.json()["hrv_method"]) == ("apple_health", "sdnn")


@pytest.mark.parametrize(
    ("source", "values"),
    [
        ("whoop", {"sleep_min": 400}),  # an account cannot be imitated
        ("apple_health", {"hrv_ms": 45, "hrv_method": "rmssd"}),
        ("health_connect", {"hrv_ms": 45, "hrv_method": "sdnn"}),
        ("health_connect", {"hrv_ms": 45}),
        ("apple_health", {"sleep_min": 400, "hrv_method": "sdnn"}),
    ],
)
async def test_the_phone_cannot_send_another_source_or_method(
    client: httpx.AsyncClient, clock: Clock, source: str, values: dict[str, Any]
) -> None:
    headers = await _athlete(client)
    night = {"ended_at": NOW.isoformat(), **values}
    assert (await _import(client, headers, source, night)).status_code == 422


async def test_switched_off_on_the_phone_its_values_go_even_without_the_consent(
    client: httpx.AsyncClient, clock: Clock
) -> None:
    headers = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    apple = {"ended_at": NOW.isoformat(), "sleep_min": 420}
    connect = {"ended_at": NOW.isoformat(), "sleep_min": 400}
    await _import(client, headers, "apple_health", apple)
    await _import(client, headers, "health_connect", connect)
    await _import(client, other, "apple_health", apple)
    saved = await client.put(
        f"{API}/checkins/today", json={**GOOD, "sleep_hours": 7}, headers=headers
    )
    await client.put(
        f"{API}/privacy/consents/health_data", json={"granted": False}, headers=headers
    )

    for _ in range(2):  # safe to repeat
        gone = await client.delete(f"{API}/recovery/apple_health", headers=headers)
        assert gone.status_code == 204

    export = (await client.get(f"{API}/privacy/export", headers=headers)).json()
    assert [row["source"] for row in export["recovery"]] == ["health_connect"]
    assert export["checkins"][0]["sleep_hours"] == saved.json()["sleep_hours"] == 7
    assert (await _offered(client, other))["sleep_hours"]["value"] == 7


async def test_an_account_is_not_switched_off_as_a_phone(
    client: httpx.AsyncClient, clock: Clock
) -> None:
    headers = await _athlete(client)
    assert (await client.delete(f"{API}/recovery/whoop", headers=headers)).status_code == 422
    assert (await client.delete(f"{API}/recovery/apple_health")).status_code == 401


async def test_device_values_are_offered_only_for_days_that_can_be_entered(
    client: httpx.AsyncClient, clock: Clock
) -> None:
    headers = await _athlete(client)
    for day, status in ((TODAY + timedelta(days=1), 422), (TODAY - timedelta(days=8), 422)):
        response = await client.get(
            f"{API}/checkins/device-values", params={"day": day.isoformat()}, headers=headers
        )
        assert response.status_code == status
    default = await client.get(f"{API}/checkins/device-values", headers=headers)
    assert default.json()["day"] == TODAY.isoformat()


async def test_values_belong_to_their_user_need_the_consent_and_are_never_logged(
    client: httpx.AsyncClient, clock: Clock, watch: Watch, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="buddy_coach")
    watch.nights = [_night(sleep=437.5, hrv=61.7)]
    headers = await _connected_with_recovery(client, clock)
    other = await _athlete(client, "other@example.com")
    assert (await _offered(client, other))["sleep_hours"] is None
    assert not {"437", "438", "61.7"} & set(caplog.text.split())

    await client.put(
        f"{API}/privacy/consents/health_data", json={"granted": False}, headers=headers
    )
    refused = await client.get(f"{API}/checkins/device-values", headers=headers)
    night = {"ended_at": NOW.isoformat(), "sleep_min": 400}
    assert refused.status_code == 403
    assert (await _import(client, headers, "apple_health", night)).status_code == 403


async def test_values_older_than_30_days_are_deleted_and_check_ins_stay(
    app: FastAPI, client: httpx.AsyncClient, clock: Clock
) -> None:
    headers = await _athlete(client)
    night = {"ended_at": NOW.isoformat(), "sleep_min": 420}
    await _import(client, headers, "health_connect", night)
    await client.put(f"{API}/checkins/today", json={**GOOD, "sleep_hours": 7}, headers=headers)

    assert await purge_recovery_days(app.state.db, lambda: NOW + timedelta(days=30)) == 0
    assert await purge_recovery_days(app.state.db, lambda: NOW + timedelta(days=31)) == 1

    async with app.state.db.engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM recovery_days"))).scalar_one() == 0
    kept = (await client.get(f"{API}/checkins/today", headers=headers)).json()
    assert (kept["sleep_hours"], kept["sleep_hours_source"]) == (7, "health_connect")


async def test_oauth_state_can_be_used_only_once_sequentially_and_concurrently(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    exchanges = 0
    original = watch.exchange

    async def counting_exchange(code: str, now: datetime) -> Tokens:
        nonlocal exchanges
        exchanges += 1
        return await original(code, now)

    watch.exchange = counting_exchange  # type: ignore[method-assign]
    headers = await _athlete(client)
    started = await client.post(f"{URL}/whoop/connect", headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}

    first, second = await asyncio.gather(
        client.post(f"{URL}/whoop/callback", json=query, headers=headers),
        client.post(f"{URL}/whoop/callback", json=query, headers=headers),
    )
    statuses = sorted([first.status_code, second.status_code])
    assert statuses == [200, 422]
    refused = first if first.status_code == 422 else second
    assert refused.json()["reason"] == "connection_expired"
    assert exchanges == 1

    replay = await client.post(f"{URL}/whoop/callback", json=query, headers=headers)
    assert replay.status_code == 422
    assert replay.json()["reason"] == "connection_expired"
    assert exchanges == 1


async def test_starting_a_new_oauth_connect_replaces_the_previous_state(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    first = await client.post(f"{URL}/whoop/connect", headers=headers)
    second = await client.post(f"{URL}/whoop/connect", headers=headers)
    q1 = {k: v[0] for k, v in parse_qs(urlsplit(first.json()["authorize_url"]).query).items()}
    q2 = {k: v[0] for k, v in parse_qs(urlsplit(second.json()["authorize_url"]).query).items()}

    old = await client.post(f"{URL}/whoop/callback", json=q1, headers=headers)
    assert old.status_code == 422
    assert old.json()["reason"] == "connection_expired"
    assert (await client.post(f"{URL}/whoop/callback", json=q2, headers=headers)).status_code == 200


async def test_disconnect_invalidates_a_pending_oauth_state(
    client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _connected_with_recovery(client, clock)
    started = await client.post(f"{URL}/whoop/connect", headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}

    assert (await client.delete(f"{URL}/whoop", headers=headers)).status_code == 204
    late = await client.post(f"{URL}/whoop/callback", json=query, headers=headers)
    assert late.status_code == 422
    assert late.json()["reason"] == "connection_expired"
    assert (await _whoop(client, headers))["status"] == "not_connected"


async def test_oauth_state_without_nonce_is_refused_with_422(
    app: FastAPI, client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    me = (await client.get(f"{API}/users/me", headers=headers)).json()["id"]
    state = jwt.encode(
        {
            "sub": me,
            "provider": "whoop",
            "aud": STATE_AUDIENCE,
            "exp": int((NOW + timedelta(minutes=5)).timestamp()),
        },
        app.state.settings.jwt_secret.get_secret_value(),
        algorithm=app.state.settings.jwt_algorithm,
    )
    response = await client.post(
        f"{URL}/whoop/callback", json={"code": "c", "state": state}, headers=headers
    )
    assert response.status_code == 422
    assert response.json()["reason"] == "connection_expired"


async def test_purge_attempts_removes_only_expired_oauth_states(
    app: FastAPI, client: httpx.AsyncClient, clock: Clock, watch: Watch
) -> None:
    headers = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    await client.post(f"{URL}/whoop/connect", headers=headers)
    clock.now = NOW + timedelta(minutes=15)
    await client.post(f"{URL}/whoop/connect", headers=other)

    await purge_attempts(app.state.settings, app.state.db, clock)

    async with app.state.db.engine.connect() as conn:
        count = (
            await conn.execute(text("SELECT count(*) FROM integrations_oauth_states"))
        ).scalar_one()
    assert count == 1
