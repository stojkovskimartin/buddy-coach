"""Sleep and recovery of WHOOP, Withings and Polar against scripted providers: no real calls."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from buddy_coach.integrations.domain import (
    RECOVERY_WINDOW,
    ProviderBusyError,
    ProviderError,
    ReconnectRequiredError,
    RecoveryNotAllowedError,
)
from buddy_coach.integrations.polar import API_URL, PolarClient
from buddy_coach.integrations.whoop import RECOVERY_URL, SLEEP_URL, WORKOUTS_URL, WhoopClient
from buddy_coach.integrations.withings import SLEEP_URL as WITHINGS_SLEEP_URL
from buddy_coach.integrations.withings import WithingsClient

NOW = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
START, END = "2026-12-09T22:00:00.000Z", "2026-12-10T06:00:00.000Z"
Client = WhoopClient | WithingsClient | PolarClient


def _client(kind: type[Client], handler: Callable[[httpx.Request], httpx.Response]) -> Client:
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return kind(http, "client-id", "client-secret", "http://localhost/callback")


def _whoop_sleep(sleep_id: str = "s1", **changes: Any) -> dict[str, Any]:
    stages = {
        "total_in_bed_time_milli": 28_800_000,
        "total_awake_time_milli": 1_800_000,
        "total_light_sleep_time_milli": 14_400_000,
        "total_slow_wave_sleep_time_milli": 5_400_000,
        "total_rem_sleep_time_milli": 7_200_000,
    }
    return {
        "id": sleep_id,
        "start": START,
        "end": END,
        "nap": False,
        "score_state": "SCORED",
        "score": {"stage_summary": stages},
        **changes,
    }


def _whoop_recovery(sleep_id: str = "s1", **changes: Any) -> dict[str, Any]:
    score = {"hrv_rmssd_milli": 61.8, "resting_heart_rate": 48}
    return {"sleep_id": sleep_id, "score_state": "SCORED", "score": score, **changes}


async def test_whoop_gives_time_asleep_with_the_recovery_of_that_sleep() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if str(request.url.copy_with(query=None)) == SLEEP_URL:
            if "nextToken" not in request.url.params:
                nap = _whoop_sleep("nap", nap=True)
                pending = _whoop_sleep("later", score_state="PENDING_SCORE", score=None)
                records = [_whoop_sleep(), nap, pending, _whoop_sleep("bad", end="soon"), "x"]
                return httpx.Response(200, json={"records": records, "next_token": "p2"})
            return httpx.Response(200, json={"records": [_whoop_sleep("s2")]})
        assert str(request.url.copy_with(query=None)) == RECOVERY_URL
        pending = _whoop_recovery("s2", score_state="PENDING_SCORE")
        return httpx.Response(200, json={"records": [_whoop_recovery(), pending]})

    pulled = await _client(WhoopClient, handler).pull_recovery("token", NOW)

    assert pulled.since == NOW - RECOVERY_WINDOW
    assert seen[0].url.params["start"] == "2026-11-25T12:00:00Z"
    first, second = pulled.nights
    # 4 h light, 1.5 h slow wave and 2 h REM; not the 8 h in bed.
    assert (first.sleep_min, first.hrv_ms, first.resting_hr) == (450, 61.8, 48)
    assert first.ended_at == datetime(2026, 12, 10, 6, 0, tzinfo=UTC)
    assert (second.sleep_min, second.hrv_ms, second.resting_hr) == (450, None, None)
    assert pulled.skipped == 2  # the unreadable ones, not the nap or the unscored


async def test_withings_gives_the_time_asleep_only() -> None:
    forms: list[dict[str, str]] = []
    start, end = 1_796_853_600, 1_796_882_400

    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == WITHINGS_SLEEP_URL
        forms.append({k: v[0] for k, v in parse_qs(request.content.decode()).items()})
        if "offset" not in forms[-1]:
            data = {"total_sleep_time": 25_200, "hr_average": 55}
            series = [{"startdate": start, "enddate": end, "data": data}, {"data": {}}]
            body = {"series": series, "more": True, "offset": 2}
            return httpx.Response(200, json={"status": 0, "body": body})
        series = [{"startdate": start, "enddate": end, "data": {"asleepduration": 24_000}}]
        return httpx.Response(200, json={"status": 0, "body": {"series": series, "more": False}})

    pulled = await _client(WithingsClient, handler).pull_recovery("token", NOW)

    assert (forms[0]["action"], forms[0]["startdateymd"], forms[0]["enddateymd"]) == (
        "getsummary",
        "2026-11-25",
        "2026-12-11",
    )
    assert "hr_average" not in forms[0]["data_fields"]  # only what is used is asked for
    assert [n.sleep_min for n in pulled.nights] == [420, 400]
    assert {(n.hrv_ms, n.resting_hr) for n in pulled.nights} == {(None, None)}
    assert pulled.skipped == 1


async def test_polar_gives_sleep_and_the_hrv_of_the_same_date() -> None:
    def night(day: int, **changes: Any) -> dict[str, Any]:
        return {
            "date": f"2026-12-{day:02d}",
            "sleep_start_time": f"2026-12-{day - 1:02d}T23:00:00+01:00",
            "sleep_end_time": f"2026-12-{day:02d}T07:00:00+01:00",
            "light_sleep": 14_400,
            "deep_sleep": 5_400,
            "rem_sleep": 5_400,
            "unrecognized_sleep_stage": 600,
            "total_interruption_duration": 1_200,
            **changes,
        }

    old = night(2, sleep_end_time="2026-11-20T07:00:00+01:00")  # before the window
    nights = [night(10), night(9), old, night(8, light_sleep=None)]
    recharge = {"date": "2026-12-10", "heart_rate_avg": 58, "heart_rate_variability_avg": 44}

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == f"{API_URL}/users/sleep":
            return httpx.Response(200, json={"nights": nights})
        assert str(request.url) == f"{API_URL}/users/nightly-recharge"
        return httpx.Response(200, json={"recharges": [recharge]})

    pulled = await _client(PolarClient, handler).pull_recovery("token", NOW)

    assert [(n.sleep_min, n.hrv_ms, n.resting_hr) for n in pulled.nights] == [
        (430, 44, None),  # the average heart rate asleep is no resting heart rate
        (430, None, None),
    ]
    assert pulled.nights[0].ended_at == datetime(2026, 12, 10, 6, 0, tzinfo=UTC)
    assert pulled.skipped == 1


async def test_no_polar_nights_is_an_empty_pull() -> None:
    pulled = await _client(PolarClient, lambda _: httpx.Response(204)).pull_recovery("t", NOW)
    assert (pulled.nights, pulled.skipped) == ([], 0)


async def test_a_whoop_401_for_sleep_alone_keeps_the_connection() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url.copy_with(query=None)) == WORKOUTS_URL:
            return httpx.Response(200, json={"records": []})
        return httpx.Response(401)

    with pytest.raises(RecoveryNotAllowedError):
        await _client(WhoopClient, handler).pull_recovery("token", NOW)


def _status(code: int) -> httpx.Response:
    return httpx.Response(200, json={"status": code, "body": {}})


@pytest.mark.parametrize(
    ("kind", "response", "error"),
    [
        (WhoopClient, httpx.Response(403), RecoveryNotAllowedError),
        (WhoopClient, httpx.Response(401), ReconnectRequiredError),  # workouts too
        (WhoopClient, httpx.Response(429), ProviderBusyError),
        (WhoopClient, httpx.Response(500), ProviderError),
        (WhoopClient, httpx.Response(200, json={"records": None}), ProviderError),
        (PolarClient, httpx.Response(403), RecoveryNotAllowedError),
        (PolarClient, httpx.Response(401), ReconnectRequiredError),
        (PolarClient, httpx.Response(429), ProviderBusyError),
        (PolarClient, httpx.Response(200, json={"nights": {}}), ProviderError),
        (WithingsClient, _status(2555), RecoveryNotAllowedError),
        (WithingsClient, _status(401), ReconnectRequiredError),
        (WithingsClient, _status(601), ProviderBusyError),
        (WithingsClient, _status(2556), ProviderError),
        (WithingsClient, _status(0), ProviderError),  # no list of nights
    ],
)
async def test_what_a_refused_or_failed_answer_means(
    kind: type[Client], response: httpx.Response, error: type[Exception]
) -> None:
    with pytest.raises(error) as caught:
        await _client(kind, lambda _: response).pull_recovery("token", NOW)
    assert type(caught.value) is error


@pytest.mark.parametrize(
    ("kind", "usual", "wider"),
    [
        (WhoopClient, "offline read:workout", "offline read:workout read:recovery read:sleep"),
        (WithingsClient, "user.metrics", "user.metrics,user.activity"),
        (PolarClient, "accesslink.read_all", "accesslink.read_all"),
    ],
)
def test_the_sign_in_asks_for_more_only_when_recovery_was_chosen(
    kind: type[Client], usual: str, wider: str
) -> None:
    client = _client(kind, lambda _: httpx.Response(500))

    def scope(recovery: bool) -> str:
        url = urlsplit(client.authorize_url("state", recovery=recovery))
        return parse_qs(url.query)["scope"][0]

    assert (scope(False), scope(True)) == (usual, wider)


@pytest.mark.parametrize(
    ("kind", "sent", "scopes"),
    [
        (WhoopClient, "offline read:sleep", {"offline", "read:sleep"}),
        (WithingsClient, "user.metrics,user.activity", {"user.metrics", "user.activity"}),
        (WhoopClient, None, None),
        (WithingsClient, None, None),
    ],
)
async def test_the_token_answer_says_what_was_allowed(
    kind: type[Client], sent: str | None, scopes: set[str] | None
) -> None:
    tokens = {"access_token": "a", "refresh_token": "r", "expires_in": 60, "scope": sent}

    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={**tokens, "status": 0, "body": tokens})

    assert (await _client(kind, handler).exchange("code", NOW)).scopes == scopes


async def test_a_withings_answer_that_never_moves_on_is_a_provider_error() -> None:
    body = {"series": [], "more": True, "offset": 0}
    client = _client(
        WithingsClient, lambda _: httpx.Response(200, json={"status": 0, "body": body})
    )
    with pytest.raises(ProviderError):
        await client.pull_recovery("token", NOW + timedelta(days=1))
