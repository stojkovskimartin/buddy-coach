"""Polar AccessLink client against a scripted Polar: no real calls."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from buddy_coach.integrations.domain import ProviderError, ReconnectRequiredError
from buddy_coach.integrations.http import MAX_RESPONSE_BYTES
from buddy_coach.integrations.polar import (
    API_URL,
    AUTHORIZE_URL,
    TOKEN_URL,
    PolarClient,
    workout_from_polar,
)
from buddy_coach.workouts.domain import ActivityType, WorkoutSource

NOW = datetime(2026, 12, 3, 18, 0, tzinfo=UTC)
UPLOADED_MS = int(datetime(2026, 12, 2, 10, 40, 2, tzinfo=UTC).timestamp() * 1000)
"""The upload time of ``_exercise()``."""
REDIRECT = "http://localhost:5173/connections/callback"


def _exercise(**changes: Any) -> dict[str, Any]:
    exercise: dict[str, Any] = {
        "id": "2AC312F",
        "upload_time": "2026-12-02T10:40:02.000Z",
        "start_time": "2026-12-02T08:30:00",
        "start_time_utc_offset": 60,
        "duration": "PT1H2M30S",
        "distance": 12_400,
        "calories": 780,
        "heart_rate": {"average": 148, "maximum": 172},
        "sport": "RUNNING",
        "detailed_sport_info": "TRAIL_RUNNING",
    }
    return exercise | changes


def test_an_exercise_becomes_a_workout_in_its_own_time_zone() -> None:
    workout = workout_from_polar(_exercise(), NOW)

    assert workout is not None
    assert workout.source is WorkoutSource.POLAR
    assert workout.external_id == "2AC312F"
    assert workout.activity is ActivityType.TRAIL_RUNNING
    assert workout.started_at == datetime(2026, 12, 2, 7, 30, tzinfo=UTC)
    assert (workout.duration_min, workout.distance_km, workout.kcal) == (62.5, 12.4, 780)
    assert (workout.avg_hr, workout.max_hr) == (148, 172)


def test_the_sport_falls_back_to_the_main_sport_then_other() -> None:
    cycling = workout_from_polar(_exercise(detailed_sport_info="GRAVEL_X", sport="CYCLING"), NOW)
    other = workout_from_polar(_exercise(detailed_sport_info="WATERSKI", sport="OTHER"), NOW)
    assert cycling is not None
    assert other is not None
    assert (cycling.activity, other.activity) == (ActivityType.CYCLING, ActivityType.OTHER)


def test_implausible_measurements_are_left_out() -> None:
    workout = workout_from_polar(
        _exercise(heart_rate={"average": 150, "maximum": 120}, distance=-5, calories=True), NOW
    )
    assert workout is not None
    assert (workout.avg_hr, workout.max_hr, workout.distance_km, workout.kcal) == (
        150,
        None,
        None,
        None,
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"id": None},
        {"duration": "P1D"},
        {"duration": "PT25H"},
        {"duration": None},
        {"start_time": "yesterday"},
        {"start_time": "2026-12-05T08:00:00"},  # in the future
    ],
)
def test_unusable_exercises_are_skipped(changes: dict[str, Any]) -> None:
    assert workout_from_polar(_exercise(**changes), NOW) is None


@dataclass
class FakePolar:
    """Answers like Polar AccessLink and records what it was asked."""

    exercises: Any = field(default_factory=lambda: [_exercise()])
    register_status: int = 200
    exercises_status: int = 200
    delete_status: int = 204
    user_id: int = 10579
    calls: list[tuple[str, str]] = field(default_factory=list)

    def handler(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.calls.append((request.method, url))
        if url == TOKEN_URL:
            assert request.headers["Authorization"].startswith("Basic ")
            form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
            if form["code"] != "the-code":
                return httpx.Response(400, json={"error": "invalid_grant"})
            body = {
                "access_token": "polar-token",
                "token_type": "bearer",
                "expires_in": 31535999,
                "x_user_id": self.user_id,
            }
            return httpx.Response(200, json=body)
        assert request.headers["Authorization"] == "Bearer polar-token"
        if url == f"{API_URL}/users":
            member = json.loads(request.content)["member-id"]
            assert len(member) == 32  # random, never our user id
            return httpx.Response(self.register_status, json={"polar-user-id": 10579})
        if url == f"{API_URL}/exercises":
            return httpx.Response(self.exercises_status, json=self.exercises)
        assert request.method == "DELETE"
        assert url.startswith(f"{API_URL}/users/")
        return httpx.Response(self.delete_status)


async def _client(fake: FakePolar) -> PolarClient:
    http = httpx.AsyncClient(transport=httpx.MockTransport(fake.handler))
    return PolarClient(http, "client-id", "client-secret", REDIRECT)


async def test_the_sign_in_asks_for_all_data_and_returns_to_the_web_app() -> None:
    url = urlsplit((await _client(FakePolar())).authorize_url("the-state"))
    query = {k: v[0] for k, v in parse_qs(url.query).items()}
    assert f"{url.scheme}://{url.netloc}{url.path}" == AUTHORIZE_URL
    assert query == {
        "response_type": "code",
        "client_id": "client-id",
        "scope": "accesslink.read_all",
        "redirect_uri": REDIRECT,
        "state": "the-state",
    }


@pytest.mark.parametrize("register_status", [200, 409])
async def test_the_exchange_registers_the_user(register_status: int) -> None:
    fake = FakePolar(register_status=register_status)
    tokens = await (await _client(fake)).exchange("the-code", NOW)

    assert (tokens.access_token, tokens.refresh_token, tokens.provider_user_id) == (
        "polar-token",
        "",
        "10579",
    )
    assert tokens.expires_at == NOW + timedelta(seconds=31535999)
    assert fake.calls[-1] == ("POST", f"{API_URL}/users")


async def test_a_refused_code_or_missing_polar_consents_ask_to_connect_again() -> None:
    with pytest.raises(ReconnectRequiredError):
        await (await _client(FakePolar())).exchange("old-code", NOW)
    with pytest.raises(ReconnectRequiredError, match="consents"):
        await (await _client(FakePolar(register_status=403))).exchange("the-code", NOW)
    with pytest.raises(ProviderError):
        await (await _client(FakePolar(register_status=500))).exchange("the-code", NOW)


async def test_polar_tokens_cannot_be_refreshed() -> None:
    with pytest.raises(ReconnectRequiredError):
        await (await _client(FakePolar())).refresh("", NOW)


async def test_the_pull_imports_usable_exercises_and_counts_the_rest() -> None:
    fake = FakePolar(exercises=[_exercise(), _exercise(id="B", duration="PT30H"), "junk"])
    pulled = await (await _client(fake)).pull("polar-token", NOW, None)

    assert [w.external_id for w in pulled.workouts] == ["2AC312F"]
    assert pulled.skipped == 2
    assert pulled.cursor == UPLOADED_MS


async def test_a_sync_passes_on_only_exercises_uploaded_since_the_cursor() -> None:
    later = _exercise(id="C", upload_time="2026-12-03T09:00:00.000Z")
    fake = FakePolar(exercises=[_exercise(), later, _exercise(id="D", upload_time=None)])

    pulled = await (await _client(fake)).pull("polar-token", NOW, UPLOADED_MS)

    assert [w.external_id for w in pulled.workouts] == ["C", "D"]  # no upload time: kept
    assert pulled.cursor == int(datetime(2026, 12, 3, 9, tzinfo=UTC).timestamp() * 1000)
    client = await _client(FakePolar(exercises=[later]))
    again = await client.pull("polar-token", NOW, pulled.cursor)
    assert (again.workouts, again.skipped, again.cursor) == ([], 0, pulled.cursor)


async def test_no_new_exercises_is_an_empty_pull() -> None:
    pulled = await (await _client(FakePolar(exercises_status=204, exercises=None))).pull(
        "polar-token", NOW, None
    )
    assert (pulled.workouts, pulled.skipped, pulled.cursor) == ([], 0, None)


@pytest.mark.parametrize(
    ("status", "body", "error"),
    [
        (401, {}, ReconnectRequiredError),
        (403, {}, ReconnectRequiredError),
        (429, {}, ProviderError),
        (200, {"not": "a list"}, ProviderError),
    ],
)
async def test_pull_failures(status: int, body: Any, error: type[Exception]) -> None:
    fake = FakePolar(exercises_status=status, exercises=body)
    with pytest.raises(error):
        await (await _client(fake)).pull("polar-token", NOW, None)


async def test_revoking_deregisters_the_user() -> None:
    fake = FakePolar()
    client = await _client(fake)

    await client.revoke("polar-token", "10579")
    await client.revoke("polar-token", None)  # nothing to deregister

    assert fake.calls == [("DELETE", f"{API_URL}/users/10579")]
    with pytest.raises(ProviderError):
        await (await _client(FakePolar(delete_status=500))).revoke("polar-token", "10579")


async def test_answers_over_5_mb_are_refused_before_they_are_read_whole() -> None:
    big = b"[" + b" " * MAX_RESPONSE_BYTES + b"]"

    def declared(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=big)

    def streamed(request: httpx.Request) -> httpx.Response:  # no Content-Length
        return httpx.Response(200, stream=_Chunks(big))

    for handler in (declared, streamed):
        http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        client = PolarClient(http, "client-id", "client-secret", REDIRECT)
        with pytest.raises(ProviderError, match="too much data"):
            await client.pull("polar-token", NOW, None)


async def test_a_network_failure_is_a_provider_error() -> None:
    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    http = httpx.AsyncClient(transport=httpx.MockTransport(broken))
    with pytest.raises(ProviderError, match="did not answer"):
        await PolarClient(http, "id", "secret", REDIRECT).pull("polar-token", NOW, None)


class _Chunks(httpx.AsyncByteStream):
    def __init__(self, body: bytes) -> None:
        self._body = body

    async def __aiter__(self) -> AsyncIterator[bytes]:
        for start in range(0, len(self._body), 65536):
            yield self._body[start : start + 65536]
