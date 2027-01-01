"""Integration tests for GET /api/v1/planning/week."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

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


async def test_export_requires_auth_and_consent(client: httpx.AsyncClient) -> None:
    assert (await client.get(f"{URL}/export.ics")).status_code == 401
    assert (await client.get("/api/v1/planning/days/2026-11-18/export.zwo")).status_code == 401

    headers = await _athlete(client, "export-consent@example.com")
    await client.put(
        "/api/v1/privacy/consents/health_data",
        json={"granted": False, "version": 2},
        headers=headers,
    )
    assert (await client.get(f"{URL}/export.ics", headers=headers)).status_code == 403
    assert (
        await client.get("/api/v1/planning/days/2026-11-18/export.zwo", headers=headers)
    ).status_code == 403


async def test_export_week_ics_and_day_zwo(app: FastAPI, client: httpx.AsyncClient) -> None:
    now = {"at": datetime(2026, 11, 18, 12, 0, tzinfo=UTC)}
    app.state.now = now
    app.dependency_overrides[get_clock] = lambda: lambda: now["at"]
    try:
        headers = await _athlete(client, "export-ok@example.com")
        week = (await client.get(URL, headers=headers)).json()

        ics_res = await client.get(f"{URL}/export.ics", headers=headers)
        assert ics_res.status_code == 200
        assert ics_res.headers["content-type"].startswith("text/calendar")
        assert ics_res.headers["cache-control"] == "no-store"
        assert "attachment; filename=" in ics_res.headers["content-disposition"]
        assert "BEGIN:VCALENDAR\r\n" in ics_res.text
        assert "DTSTAMP:20261118T120000Z\r\n" in ics_res.text

        # Outside week -> 404.
        outside = await client.get("/api/v1/planning/days/2026-01-01/export.zwo", headers=headers)
        assert outside.status_code == 404

        # Rest day -> 422 rest_day.
        rest_day = next(s["day"] for s in week["sessions"] if s["kind"] == "rest")
        rest_res = await client.get(f"/api/v1/planning/days/{rest_day}/export.zwo", headers=headers)
        assert rest_res.status_code == 422
        assert rest_res.json()["reason"] == "rest_day"

        # Ride or run -> 200 application/xml.
        active = next(
            s
            for s in week["sessions"]
            if s["kind"] not in ("rest", "strength") and s["duration_min"] > 0
        )
        zwo_res = await client.get(
            f"/api/v1/planning/days/{active['day']}/export.zwo", headers=headers
        )
        assert zwo_res.status_code == 200
        assert zwo_res.headers["content-type"].startswith("application/xml")
        assert zwo_res.headers["cache-control"] == "no-store"
        assert "<workout_file>" in zwo_res.text

        # Strength -> 422 strength_session: the file is a ride.
        goal = {"goal_type": "strength", "title": "Strong", "priority": "primary"}
        assert (await client.post("/api/v1/goals", json=goal, headers=headers)).status_code == 201
        week = (await client.get(URL, headers=headers)).json()
        strength = next(s["day"] for s in week["sessions"] if s["kind"] == "strength")
        refused = await client.get(f"/api/v1/planning/days/{strength}/export.zwo", headers=headers)
        assert refused.status_code == 422
        assert refused.json()["reason"] == "strength_session"
    finally:
        app.dependency_overrides.pop(get_clock, None)


async def test_an_open_health_point_makes_the_week_a_safe_start_until_it_is_cleared(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    monday = datetime(2026, 11, 16, 12, 0, tzinfo=UTC)
    app.dependency_overrides[get_clock] = lambda: lambda: monday
    headers = await _athlete(client, "safe-start@example.com")

    async def week(**answers: object) -> dict[str, Any]:
        saved = await client.patch("/api/v1/profile", json=answers, headers=headers)
        assert saved.status_code == 200, saved.text
        result: dict[str, Any] = (await client.get(URL, headers=headers)).json()
        return result

    usual = await week(health_points=[])
    assert (usual["safe_start"], usual["spare_areas"]) == (False, [])
    assert "strength" in {s["kind"] for s in usual["sessions"]}

    safe = await week(health_points=["injury"], injury_areas=["knee"])
    assert (safe["safe_start"], safe["spare_areas"]) == (True, ["knee"])
    assert {s["kind"] for s in safe["sessions"]} <= {"easy", "recovery", "rest"}
    assert max(s["duration_min"] for s in safe["sessions"]) <= 30
    assert safe["max_allowed_load"] < usual["max_allowed_load"]
    calendar = (await client.get(f"{URL}/export.ics", headers=headers)).text.lower()
    assert "knee" not in calendar
    assert "safe" not in calendar

    cleared = await week(cleared_points=["injury"])
    assert cleared == usual
    assert (await week(health_points=["supervised_only"]))["safe_start"] is True
    assert await week(health_points=None) == usual
