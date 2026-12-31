"""The training plan over whole blocks, opened every day through the API: an athlete who trains
exactly as planned must see progress, recovery weeks, the taper and quiet days around the race."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core.deps import get_clock
from tests.support import VALID_PROFILE, register_and_login

pytestmark = pytest.mark.integration

URL = "/api/v1/planning/week"
MONDAY = date(2026, 11, 16)
HARD = {"intervals", "tempo", "long", "strength"}
QUIET = {"rest", "easy", "recovery"}

type Json = dict[str, Any]


@dataclass
class Clock:
    """The app's clock, moved by the test."""

    now: datetime = field(default_factory=lambda: datetime.combine(MONDAY, time(9), UTC))

    def open_on(self, day: date) -> None:
        self.now = datetime.combine(day, time(9), UTC)


@pytest.fixture
def clock(app: FastAPI) -> Iterator[Clock]:
    clock = Clock()
    app.dependency_overrides[get_clock] = lambda: lambda: clock.now
    yield clock
    app.dependency_overrides.pop(get_clock, None)


@pytest.fixture
async def headers(client: httpx.AsyncClient) -> dict[str, str]:
    headers = await register_and_login(client, "progress@example.com")
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    return headers


@pytest.fixture
def add_race(
    app: FastAPI, client: httpx.AsyncClient, headers: dict[str, str]
) -> Callable[..., Awaitable[str]]:
    async def add(day: date, *, created: date = MONDAY, priority: str = "primary") -> str:
        """An event goal. The database stamps ``created_at`` with the real time, so the test
        sets the day it stands for."""
        response = await client.post(
            "/api/v1/goals",
            json={
                "goal_type": "endurance_event",
                "title": "Marathon",
                "sport": "running",
                "priority": priority,
                # The goal rules use the real today, so the race day is stored afterwards.
                "target_date": (datetime.now(UTC).date() + timedelta(days=30)).isoformat(),
            },
            headers=headers,
        )
        assert response.status_code == 201, response.text
        goal_id: str = response.json()["id"]
        async with app.state.db.engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE profile_goals SET created_at = :at, target_date = :day WHERE id = :id"
                ),
                {"at": datetime.combine(created, time(8), UTC), "day": day, "id": goal_id},
            )
        return goal_id

    return add


async def _week(client: httpx.AsyncClient, headers: dict[str, str]) -> Json:
    response = await client.get(URL, headers=headers)
    assert response.status_code == 200, response.text
    week: Json = response.json()
    return week


async def _log(
    client: httpx.AsyncClient, headers: dict[str, str], day: date, minutes: int, rpe: float
) -> None:
    logged = await client.post(
        "/api/v1/workouts",
        json={
            "activity": "running",
            "started_at": datetime.combine(day, time(8), UTC).isoformat(),
            "duration_min": minutes,
            "rpe": rpe,
        },
        headers=headers,
    )
    assert logged.status_code == 201, logged.text


async def _train(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    days: int,
    race: date | None = None,
) -> list[Json]:
    """Opens the plan every day, does the day's session (and the race), and returns each week as
    it was on its Monday. Whatever day the plan is opened, it must be Monday's plan."""
    weeks: list[Json] = []
    for n in range(days):
        day = MONDAY + timedelta(days=n)
        clock.open_on(day)
        week = await _week(client, headers)
        if day.weekday() == 0:
            weeks.append(week)
        assert week["sessions"] == weeks[-1]["sessions"], f"the plan changed on {day}"
        assert week["phase"] == weeks[-1]["phase"]
        assert week["max_allowed_load"] == weeks[-1]["max_allowed_load"]
        assert week["ramp_verdict"] == "ok"
        assert week["target_load"] <= week["max_allowed_load"]
        today = week["today_session"]
        if day == race:
            await _log(client, headers, day, 240, 9)
        elif today["kind"] != "rest":
            await _log(client, headers, day, today["duration_min"], today["target_rpe"])
    return weeks


def _kinds(weeks: list[Json]) -> dict[str, str]:
    return {s["day"]: s["kind"] for week in weeks for s in week["sessions"]}


async def test_without_a_goal_26_weeks_progress_in_blocks_with_a_recovery_week(
    client: httpx.AsyncClient, headers: dict[str, str], clock: Clock
) -> None:
    weeks = await _train(client, headers, clock, 26 * 7)
    cycle = ["base", "build", "build", "recovery"]
    assert [w["phase"] for w in weeks] == (cycle * 7)[:26]
    loads = [w["target_load"] for w in weeks]
    for n in range(3, 26, 4):
        assert loads[n] <= 0.75 * loads[n - 1]
    # Three building weeks after a recovery week start from the load before it, not from the dip.
    assert loads[4] > loads[2] * 0.95
    assert loads[8] > loads[4] > loads[0]


@pytest.mark.parametrize(
    ("weeks_before", "phases"),
    [
        (4, ["base", "build", "peak", "taper"]),
        (8, ["base", "base", "build", "recovery", "build", "peak", "taper", "taper"]),
    ],
)
async def test_the_weeks_before_a_race_reach_peak_and_taper(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    add_race: Callable[..., Awaitable[str]],
    weeks_before: int,
    phases: list[str],
) -> None:
    race = MONDAY + timedelta(days=7 * weeks_before - 1)  # a Sunday
    await add_race(race)
    weeks = await _train(client, headers, clock, 7 * weeks_before + 14, race)
    assert [w["phase"] for w in weeks[:weeks_before]] == phases
    _assert_quiet_around(race, weeks)
    assert weeks[weeks_before]["phase"] == "recovery"


@pytest.mark.parametrize("weeks_before", [16, 30])
async def test_a_long_preparation_builds_up_and_tapers(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    add_race: Callable[..., Awaitable[str]],
    weeks_before: int,
) -> None:
    race = MONDAY + timedelta(days=7 * weeks_before - 1)
    await add_race(race)
    weeks = await _train(client, headers, clock, 7 * weeks_before + 14, race)
    phases = [w["phase"] for w in weeks]
    assert phases[weeks_before - 4 : weeks_before + 1] == [
        "peak",
        "peak",
        "taper",
        "taper",
        "recovery",
    ]
    building = phases[: weeks_before - 4]
    assert set(building[3:-1:4]) == {"recovery"}
    loads = [w["target_load"] for w in weeks]
    peak = loads[weeks_before - 3]
    assert peak == max(loads)
    assert loads[weeks_before - 1] < loads[weeks_before - 2] < peak
    assert loads[weeks_before - 1] <= 0.55 * peak
    _assert_quiet_around(race, weeks)


def _assert_quiet_around(race: date, weeks: list[Json]) -> None:
    kinds = _kinds(weeks)
    assert kinds[race.isoformat()] == "rest"
    assert kinds[(race - timedelta(days=1)).isoformat()] in QUIET
    for n in range(1, 8):
        assert kinds[(race + timedelta(days=n)).isoformat()] in QUIET


@pytest.mark.parametrize("weekday", range(7))
async def test_every_weekday_of_a_race_has_a_taper_before_and_quiet_days_after(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    add_race: Callable[..., Awaitable[str]],
    weekday: int,
) -> None:
    race = MONDAY + timedelta(days=7 * 5 + weekday)
    await add_race(race)
    weeks = []
    for n in range(8):
        clock.open_on(MONDAY + timedelta(weeks=n))
        weeks.append(await _week(client, headers))
    _assert_quiet_around(race, weeks)
    days_before = {
        (date.fromisoformat(w["week_start"]) + timedelta(days=n)): w["phase"]
        for w in weeks
        for n in range(7)
    }
    tapering = [days_before[race - timedelta(days=n)] == "taper" for n in range(1, 8)]
    assert sum(tapering) >= 4


async def test_quiet_days_stay_when_the_race_is_marked_achieved_or_a_new_goal_is_set(
    app: FastAPI,
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    add_race: Callable[..., Awaitable[str]],
) -> None:
    race = MONDAY + timedelta(days=27)
    goal = await add_race(race)
    clock.open_on(race + timedelta(days=1))
    before = await _week(client, headers)
    assert before["phase"] == "recovery"
    achieved = await _close(app, client, headers, goal, "achieved", race)
    assert (achieved["phase"], achieved["sessions"]) == ("recovery", before["sessions"])
    await add_race(race + timedelta(days=120), created=race + timedelta(days=1))
    after = await _week(client, headers)
    assert (after["phase"], after["sessions"]) == ("recovery", before["sessions"])


async def _close(
    app: FastAPI,
    client: httpx.AsyncClient,
    headers: dict[str, str],
    goal: str,
    status: str,
    day: date,
) -> Json:
    """Closes a goal on ``day`` (the database stamps the real time) and opens the plan."""
    closed = await client.patch(f"/api/v1/goals/{goal}", json={"status": status}, headers=headers)
    assert closed.status_code == 200, closed.text
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE profile_goals SET updated_at = :at WHERE id = :id"),
            {"at": datetime.combine(day, time(18), UTC), "id": goal},
        )
    return await _week(client, headers)


async def test_an_abandoned_race_does_not_stop_the_training(
    app: FastAPI,
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    add_race: Callable[..., Awaitable[str]],
) -> None:
    """Neither before its date nor on the day it would have been."""
    race = MONDAY + timedelta(days=2)
    goal = await add_race(race)
    without = await _close(app, client, headers, goal, "abandoned", MONDAY)
    assert without["phase"] == "base"
    clock.open_on(race)
    on_the_day = await _week(client, headers)
    assert on_the_day["phase"] == "base"
    kinds = {s["day"]: s["kind"] for s in on_the_day["sessions"]}
    assert kinds[(race + timedelta(days=1)).isoformat()] in HARD


async def test_a_race_achieved_before_its_date_keeps_no_race_days(
    app: FastAPI,
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    add_race: Callable[..., Awaitable[str]],
) -> None:
    usual = await _week(client, headers)
    goal = await add_race(MONDAY + timedelta(days=3))
    assert await _close(app, client, headers, goal, "achieved", MONDAY) == usual


@pytest.mark.parametrize("status", ["achieved", "abandoned"])
async def test_closing_a_race_goal_after_the_race_keeps_the_quiet_days_and_the_ramp(
    app: FastAPI,
    client: httpx.AsyncClient,
    headers: dict[str, str],
    clock: Clock,
    add_race: Callable[..., Awaitable[str]],
    status: str,
) -> None:
    race = MONDAY + timedelta(days=27)
    goal = await add_race(race)
    await _train(client, headers, clock, 28, race)
    monday = race + timedelta(days=1)
    clock.open_on(monday)
    before = await _week(client, headers)
    after = await _close(app, client, headers, goal, status, race)
    assert after["phase"] == "recovery"
    assert after["sessions"] == before["sessions"]
    assert after["max_allowed_load"] == before["max_allowed_load"]
    clock.open_on(monday + timedelta(days=7))
    assert (await _week(client, headers))["max_allowed_load"] < 700  # the race adds nothing


async def test_a_skipped_recovery_week_does_not_bring_back_the_old_load_at_once(
    client: httpx.AsyncClient, headers: dict[str, str], clock: Clock
) -> None:
    """The load before a recovery week is the reference after it only as far as the recovery week
    was trained; after a week of nothing the plan restarts carefully."""
    for n in range(14, 21):  # the third week, before the recovery week
        clock.open_on(MONDAY + timedelta(days=n))
        await _log(client, headers, MONDAY + timedelta(days=n), 60, 4)
    clock.open_on(MONDAY + timedelta(days=28))
    week = await _week(client, headers)
    assert week["max_allowed_load"] == 330.0
