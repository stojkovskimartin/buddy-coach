"""Integration tests for GET /api/v1/planning/week."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI

from buddy_coach.core.deps import get_clock
from buddy_coach.profile.domain import GoalType
from buddy_coach.science.planning import PlanGoal
from tests.support import VALID_PROFILE, register_and_login

GOAL = {
    "goal_type": "endurance_event",
    "title": "Half Marathon",
    "sport": "running",
    "priority": "primary",
}

pytestmark = pytest.mark.integration

URL = "/api/v1/planning/week"


def test_plan_goal_matches_profile_goal_type_exactly() -> None:
    assert [g.value for g in PlanGoal] == [g.value for g in GoalType]


async def _athlete(client: httpx.AsyncClient, email: str = "plan@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    return headers


async def test_planning_requires_auth_and_onboarding(client: httpx.AsyncClient) -> None:
    assert (await client.get(URL)).status_code == 401
    fresh = await register_and_login(client, "no-profile@example.com")
    assert (await client.get(URL, headers=fresh)).status_code == 404


async def test_planning_requires_health_data_consent(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client, "no-consent@example.com")
    await client.put(
        "/api/v1/privacy/consents/health_data",
        json={"granted": False, "version": 2},
        headers=headers,
    )
    res = await client.get(URL, headers=headers)
    assert res.status_code == 403
    assert res.json()["code"] == "consent_required"


async def test_returns_adapted_week_and_respects_pain_and_missed_days(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    # Wednesday 2026-11-18 12:00 UTC in Europe/Zurich.
    now = {"at": datetime(2026, 11, 18, 12, 0, tzinfo=UTC)}
    app.state.now = now
    app.dependency_overrides[get_clock] = lambda: lambda: now["at"]
    try:
        headers = await _athlete(client)
        target_date = (date(2026, 11, 18) + timedelta(days=70)).isoformat()
        goal_res = await client.post(
            "/api/v1/goals",
            json={**GOAL, "target_date": target_date},
            headers=headers,
        )
        assert goal_res.status_code == 201

        res = await client.get(URL, headers=headers)
        assert res.status_code == 200
        body = res.json()
        assert body["week_start"] == "2026-11-16"
        assert body["today"] == "2026-11-18"
        assert body["goal"] == "endurance_event"
        assert body["ramp_verdict"] == "ok"
        assert len(body["sessions"]) == 7
        assert body["today_session"]["day"] == "2026-11-18"
        # Monday (2026-11-16) and Tuesday (2026-11-17) had no workouts logged -> rest (no cram).
        by_day = {s["day"]: s for s in body["sessions"]}
        assert by_day["2026-11-16"]["kind"] == "rest"
        assert by_day["2026-11-17"]["kind"] == "rest"

        # Reporting pain today overrides readiness and forces today's session to rest.
        checkin = await client.put(
            "/api/v1/checkins/today",
            json={"sleep_quality": 5, "soreness": 5, "mood": 5, "pain": True},
            headers=headers,
        )
        assert checkin.status_code in (200, 201)
        adapted = (await client.get(URL, headers=headers)).json()
        assert adapted["pain_reported"] is True
        assert adapted["today_session"]["kind"] == "rest"
        assert adapted["today_session"]["estimated_load"] == 0.0
    finally:
        app.dependency_overrides.pop(get_clock, None)


async def test_past_target_date_and_far_future_goal_do_not_error(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    now = {"at": datetime(2026, 11, 18, 12, 0, tzinfo=UTC)}
    app.state.now = now
    app.dependency_overrides[get_clock] = lambda: lambda: now["at"]
    try:
        headers = await _athlete(client, "horizon@example.com")
        far = (date(2026, 11, 18) + timedelta(days=900)).isoformat()
        created = await client.post(
            "/api/v1/goals", json={**GOAL, "target_date": far}, headers=headers
        )
        assert created.status_code == 201
        res = await client.get(URL, headers=headers)
        assert res.status_code == 200
        assert res.json()["ramp_verdict"] == "ok"

        # Advance past the goal's target_date -> falls back to rolling block (not permanent taper).
        now["at"] = datetime(2029, 6, 1, 12, 0, tzinfo=UTC)
        after = await client.get(URL, headers=headers)
        assert after.status_code == 200
        assert after.json()["phase"] == "base"
    finally:
        app.dependency_overrides.pop(get_clock, None)


async def test_defaults_to_general_fitness_without_primary_goal(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    now = {"at": datetime(2026, 11, 18, 12, 0, tzinfo=UTC)}
    app.state.now = now
    app.dependency_overrides[get_clock] = lambda: lambda: now["at"]
    try:
        headers = await _athlete(client, "no-goal@example.com")
        res = await client.get(URL, headers=headers)
        assert res.status_code == 200
        assert res.json()["goal"] == "general_fitness"
        assert res.json()["phase"] == "base"
    finally:
        app.dependency_overrides.pop(get_clock, None)


async def test_workout_pain_forces_rest_even_without_checkin(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    now = {"at": datetime(2026, 11, 18, 12, 0, tzinfo=UTC)}
    app.state.now = now
    app.dependency_overrides[get_clock] = lambda: lambda: now["at"]
    try:
        headers = await _athlete(client, "workout-pain@example.com")
        w = await client.post(
            "/api/v1/workouts",
            json={
                "activity": "running",
                "started_at": "2026-11-18T08:00:00+01:00",
                "duration_min": 40,
                "rpe": 5,
                "pain": True,
            },
            headers=headers,
        )
        assert w.status_code == 201
        res = (await client.get(URL, headers=headers)).json()
        assert res["pain_reported"] is True
        assert res["today_session"]["kind"] == "rest"
        assert res["today_session"]["estimated_load"] == 0.0
    finally:
        app.dependency_overrides.pop(get_clock, None)


async def test_low_intensity_workout_earlier_in_week_is_not_marked_missed(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    now = {"at": datetime(2026, 11, 18, 12, 0, tzinfo=UTC)}
    app.state.now = now
    app.dependency_overrides[get_clock] = lambda: lambda: now["at"]
    try:
        headers = await _athlete(client, "walk-mon@example.com")
        # Monday 2026-11-16 has a walk (excluded from training load, still counts as logged).
        w = await client.post(
            "/api/v1/workouts",
            json={
                "activity": "walking",
                "started_at": "2026-11-16T08:00:00+01:00",
                "duration_min": 45,
            },
            headers=headers,
        )
        assert w.status_code == 201
        body = (await client.get(URL, headers=headers)).json()
        by_day = {s["day"]: s for s in body["sessions"]}
        assert by_day["2026-11-16"]["kind"] != "rest"
        # Tuesday 2026-11-17 had no workout -> still marked rest.
        assert by_day["2026-11-17"]["kind"] == "rest"
    finally:
        app.dependency_overrides.pop(get_clock, None)
