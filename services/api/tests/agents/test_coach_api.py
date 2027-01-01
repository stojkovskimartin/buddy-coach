"""End-to-end through HTTP: auth, profile in Postgres, agents, tools and engines together."""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.coach.llm import LLMProvider, ScriptedLLMProvider
from buddy_coach.core.deps import get_clock
from buddy_coach.profile.domain import DailyMovement
from tests.agents.fakes import answer, call
from tests.support import VALID_PROFILE, allow_ai_coach, make_settings, register_and_login

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)
ZURICH_TODAY = date(2026, 11, 19)  # already the next day for the athlete


@pytest.fixture(autouse=True)
def frozen_clock(app: FastAPI) -> Iterator[None]:
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    yield
    app.dependency_overrides.pop(get_clock, None)


@pytest.fixture
def llm_provider() -> LLMProvider:
    return ScriptedLLMProvider.of(
        [call("get_today_targets"), answer("Your daily target is in the app.")]
    )


async def _athlete(client: httpx.AsyncClient) -> dict[str, str]:
    headers = await register_and_login(client)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    await allow_ai_coach(client, headers)
    return headers


async def _tool_result(
    client: httpx.AsyncClient,
    llm: ScriptedLLMProvider,
    headers: dict[str, str],
    tool: str,
    message: str,
) -> dict[str, Any]:
    llm.responses.clear()
    llm.responses.extend([call(tool), answer("ok")])
    response = await client.post("/api/v1/coach/chat", json={"message": message}, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["tools_used"] == [tool]
    result: dict[str, Any] = json.loads(llm.requests[-1].messages[-1].content)
    return result


async def test_coach_targets_are_the_ones_the_app_shows(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    await client.post(
        "/api/v1/goals",
        json={"goal_type": "lose_weight", "title": "Race weight", "target_weight_kg": 75},
        headers=headers,
    )

    response = await client.post(
        "/api/v1/coach/chat", json={"message": "How many calories should I eat?"}, headers=headers
    )
    assert response.status_code == 200
    body = response.json()
    assert body["agent"] == "nutrition"
    assert body["tools_used"] == ["get_today_targets"]

    tool_result = json.loads(llm_provider.requests[1].messages[-1].content)
    shown = (await client.get("/api/v1/nutrition/targets/today", headers=headers)).json()
    assert tool_result == shown
    assert tool_result["day"] == ZURICH_TODAY.isoformat()
    assert tool_result["goal"] == "lose"


async def test_coach_targets_follow_a_logged_workout_like_the_app(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    await client.post(
        "/api/v1/workouts",
        json={"activity": "running", "started_at": NOW.isoformat(), "duration_min": 60},
        headers=headers,
    )
    told = await _tool_result(
        client, llm_provider, headers, "get_today_targets", "How many calories should I eat?"
    )
    shown = (await client.get("/api/v1/nutrition/targets/today", headers=headers)).json()
    assert told == shown
    assert told["reasons"][0] == {"code": "training_logged", "kcal": 516, "minutes": 60}


@pytest.mark.parametrize("choice", [None, *DailyMovement])
async def test_the_answer_about_daily_movement_is_not_sent_to_the_model(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider, choice: DailyMovement | None
) -> None:
    headers = await _athlete(client)
    saved = await client.put(
        "/api/v1/profile", json={**VALID_PROFILE, "daily_movement": choice}, headers=headers
    )
    assert saved.status_code == 200
    told = await _tool_result(
        client, llm_provider, headers, "get_today_targets", "How many calories should I eat?"
    )
    shown = (await client.get("/api/v1/nutrition/targets/today", headers=headers)).json()
    assert {**told, "reasons": None} == {**shown, "reasons": None}  # the same numbers
    sent = "".join(m.content or "" for r in llm_provider.requests for m in r.messages)
    if choice is None:
        assert told["reasons"] == shown["reasons"]
        assert "movement_assumed" in sent
    else:
        assert told["reasons"] == [r for r in shown["reasons"] if r["code"] != f"movement_{choice}"]
        assert len(told["reasons"]) == len(shown["reasons"]) - 1
        assert choice.value not in sent


async def test_coach_reads_todays_checkin_on_the_athletes_day(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    missing = await _tool_result(
        client, llm_provider, headers, "get_today_readiness", "Am I recovered enough?"
    )
    assert "error" in missing

    await client.put(
        "/api/v1/checkins/today",
        json={"sleep_quality": 2, "soreness": 4, "mood": 3, "pain": False},
        headers=headers,
    )
    result = await _tool_result(
        client, llm_provider, headers, "get_today_readiness", "Am I recovered enough?"
    )
    shown = (await client.get("/api/v1/checkins/today", headers=headers)).json()
    assert result["readiness"] == shown["readiness"]
    assert result["sleep_quality"] == 2
    assert "day" not in result


async def test_coach_reads_the_training_load(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    await client.post(
        "/api/v1/workouts",
        json={
            "activity": "running",
            "started_at": "2026-11-18T18:00:00+01:00",
            "duration_min": 50,
            "rpe": 6,
        },
        headers=headers,
    )
    result = await _tool_result(
        client, llm_provider, headers, "get_training_load", "How is my training going?"
    )
    shown = (await client.get("/api/v1/training/load", headers=headers)).json()
    assert result["today"] == shown["today"]
    assert result["ramp"] == shown["ramp"]
    assert "days" not in result  # the day-by-day history stays out of the prompt


async def test_coach_reads_the_food_diary_without_food_names(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    food = {
        "name": "Grandma's secret recipe",
        "grams": 300,
        "protein_g": 20,
        "carbs_g": 40,
        "fat_g": 10,
    }
    await client.post(
        "/api/v1/meals/entries", json={**food, "meal": "lunch", "kcal": 330}, headers=headers
    )
    await client.post(
        "/api/v1/meals/entries", json={**food, "meal": "lunch", "kcal": 300}, headers=headers
    )
    today = await _tool_result(client, llm_provider, headers, "get_food_today", "What did I eat?")
    assert today["totals"]["kcal"] == 630
    assert today["meals"] == [{"meal": "lunch", "kcal": 630.0, "foods": 2}]
    assert "secret" not in json.dumps(today)  # user-written food names never reach the model

    week = await _tool_result(client, llm_provider, headers, "get_food_last_days", "How did I eat?")
    assert len(week["days"]) == 1
    assert week["days"][0]["day"] == ZURICH_TODAY.isoformat()


async def test_coach_reads_the_weight_trend(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    empty = await _tool_result(
        client, llm_provider, headers, "get_weight_trend", "My weight trend?"
    )
    assert (empty["latest_kg"], empty["measurements"]) == (None, 0)
    readings = [
        {
            "source": "health_connect",
            "external_id": d,
            "measured_at": f"2026-11-{d}T06:00:00+00:00",
            "weight_kg": kg,
        }
        for d, kg in [("01", 80.0), ("18", 78.0)]
    ]
    await client.post("/api/v1/body/weights/import", json={"weights": readings}, headers=headers)
    trend = await _tool_result(
        client, llm_provider, headers, "get_weight_trend", "My weight trend?"
    )
    assert (trend["latest_kg"], trend["latest_day"], trend["measurements"]) == (
        78.0,
        "2026-11-18",
        2,
    )
    assert (trend["trend_start_kg"], trend["trend_end_kg"], trend["trend_change_kg"]) == (
        80.0,
        78.0,
        -2.0,
    )


async def test_coach_requires_authentication(client: httpx.AsyncClient) -> None:
    response = await client.post("/api/v1/coach/chat", json={"message": "hi"})
    assert response.status_code == 401


async def test_without_ai_consent_the_model_is_never_called(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await register_and_login(client)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    response = await client.post(
        "/api/v1/coach/chat", json={"message": "What should I eat today?"}, headers=headers
    )
    assert response.status_code == 403
    body = response.json()
    assert body["code"] == "consent_required"
    assert body["purpose"] == "ai_coach"
    assert llm_provider.requests == []


async def test_withdrawn_ai_consent_stops_the_coach(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    await client.put("/api/v1/privacy/consents/ai_coach", json={"granted": False}, headers=headers)
    response = await client.post("/api/v1/coach/chat", json={"message": "hi"}, headers=headers)
    assert response.status_code == 403
    assert llm_provider.requests == []


async def test_escalation_over_http_needs_no_ai_consent(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)  # no ai_coach consent: the guard still answers
    response = await client.post(
        "/api/v1/coach/chat", json={"message": "I fainted during my run"}, headers=headers
    )
    body = response.json()
    assert body["escalated"] is True
    assert body["safety_category"] == "emergency"
    assert "144" in body["reply"]


async def test_message_length_is_limited(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.post(
        "/api/v1/coach/chat", json={"message": "x" * 2001}, headers=headers
    )
    assert response.status_code == 422


async def test_goal_days_to_target_are_computed(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    llm_provider.responses.clear()
    llm_provider.responses.extend([call("list_goals"), answer("Keep going.")])
    headers = await _athlete(client)
    target = ZURICH_TODAY + timedelta(days=100)  # counted from the athlete's day
    await client.post(
        "/api/v1/goals",
        json={
            "goal_type": "endurance_event",
            "title": "Marathon",
            "sport": "running",
            "target_date": target.isoformat(),
        },
        headers=headers,
    )
    await client.post(
        "/api/v1/coach/chat", json={"message": "How is my progress?"}, headers=headers
    )
    goals = json.loads(llm_provider.requests[1].messages[-1].content)["goals"]
    assert goals[0]["days_to_target"] == 100
    assert "id" not in goals[0]  # no identifiers are sent to the model
    assert "title" not in goals[0]  # no user free text either


async def test_without_the_health_data_consent_the_coach_refuses(
    app: FastAPI, client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)  # ai_coach given
    async with app.state.db.engine.begin() as conn:  # an account from before consents existed
        await conn.execute(text("DELETE FROM consent_records WHERE purpose = 'health_data'"))
    response = await client.post("/api/v1/coach/chat", json={"message": "hi"}, headers=headers)
    assert response.status_code == 403
    assert response.json()["code"] == "consent_required"
    assert response.json()["purpose"] == "health_data"
    assert llm_provider.requests == []


async def test_the_model_gets_the_readiness_but_no_raw_device_value(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    night = {
        "ended_at": NOW.isoformat(),
        "sleep_min": 420,
        "hrv_ms": 45,
        "hrv_method": "rmssd",
        "resting_hr": 53,
    }
    imported = await client.post(
        "/api/v1/recovery/import",
        json={"source": "health_connect", "nights": [night]},
        headers=headers,
    )
    assert imported.json()["created"] == 1
    values = {
        "sleep_quality": 4,
        "soreness": 4,
        "mood": 4,
        "sleep_hours": 6.8,  # shown from the device before it was corrected
        "sleep_hours_source": "health_connect",
        "hrv_ms": 45,
        "resting_hr": 55,
        "resting_hr_source": None,
    }
    await client.put("/api/v1/checkins/today", json=values, headers=headers)

    result = await _tool_result(
        client, llm_provider, headers, "get_today_readiness", "Am I recovered enough?"
    )

    assert (result["hrv_ms"], result["sleep_hours"]) == (None, None)  # taken from the device
    assert result["resting_hr"] == 55  # typed in by the athlete, as before
    assert result["readiness"]["score"] == 75
    assert "health_connect" not in str(result)


async def _withings(app: FastAPI, client: httpx.AsyncClient, headers: dict[str, str]) -> None:
    """Connect the fake Withings: a weigh-in on each of the last days, about 78 kg."""
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        integrations_key=Fernet.generate_key().decode(),
        fake_providers=True,
    )
    started = await client.post("/api/v1/integrations/withings/connect", headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    done = await client.post("/api/v1/integrations/withings/callback", json=query, headers=headers)
    assert done.json()["created"] > 20


async def test_withings_weights_never_reach_the_model(
    app: FastAPI, client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    typed = {"weight_kg": 80.5, "measured_at": (NOW - timedelta(days=9)).isoformat()}
    await client.post("/api/v1/body/weights", json=typed, headers=headers)
    await _withings(app, client, headers)

    trend = await _tool_result(client, llm_provider, headers, "get_weight_trend", "My weight?")
    profile = await _tool_result(client, llm_provider, headers, "get_profile_summary", "My weight?")

    # Only what the athlete typed in; the note says that there is more.
    assert (trend["latest_kg"], trend["measurements"]) == (80.5, 1)
    assert (trend["trend_start_kg"], trend["trend_end_kg"]) == (80.5, 80.5)
    assert "not available to you" in trend["note"]
    assert profile["weight_kg"] is None
    assert "not available to you" in profile["weight_note"]
    shown = (await client.get("/api/v1/profile", headers=headers)).json()
    assert shown["weight_kg"] != 80.5  # the app itself still uses the newest weigh-in


async def test_the_profile_weight_stays_withheld_until_it_is_typed_in(
    app: FastAPI, client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)

    async def seen() -> float | None:
        result = await _tool_result(
            client, llm_provider, headers, "get_profile_summary", "My weight?"
        )
        weight: float | None = result["weight_kg"]
        return weight

    assert await seen() == VALID_PROFILE["weight_kg"]
    await _withings(app, client, headers)
    weights = (await client.get("/api/v1/body/weights", headers=headers)).json()["weights"]
    for weight in weights:
        await client.delete(f"/api/v1/body/weights/{weight['id']}", headers=headers)
    assert await seen() is None  # the deleted weigh-in is still the profile's weight
    current = (await client.get("/api/v1/profile", headers=headers)).json()["weight_kg"]
    same = {**VALID_PROFILE, "height_cm": 183, "weight_kg": current}
    await client.put("/api/v1/profile", json=same, headers=headers)
    assert await seen() is None  # saving the form does not make it typed in
    await client.put("/api/v1/profile", json={**same, "weight_kg": current + 2}, headers=headers)
    assert await seen() == current + 2


async def test_get_planned_week_matches_http_endpoint(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    http_plan = (await client.get("/api/v1/planning/week", headers=headers)).json()
    tool_plan = await _tool_result(
        client, llm_provider, headers, "get_planned_week", "Plan my intervals today"
    )
    assert http_plan.pop("spare_areas") == []
    assert tool_plan == http_plan
    assert tool_plan["adapted_for_readiness"] is None


async def test_get_planned_week_fails_before_onboarding(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await register_and_login(client)
    await allow_ai_coach(client, headers)
    llm_provider.responses.clear()
    llm_provider.responses.extend([call("get_planned_week"), answer("Complete onboarding first.")])
    response = await client.post(
        "/api/v1/coach/chat", json={"message": "Plan my intervals today"}, headers=headers
    )
    assert response.status_code == 200, response.text
    payload = json.loads(llm_provider.requests[1].messages[-1].content)
    assert "error" in payload
    assert "onboarding" in payload["error"].lower()


async def test_the_model_learns_of_the_safe_start_and_the_diet_but_no_health_answer(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider
) -> None:
    headers = await _athlete(client)
    answers = {
        "health_points": ["pregnancy_birth", "injury"],
        "injury_areas": ["knee"],
        "diet_type": "vegan",
        "allergies": ["peanuts", "lupin"],
        "meals_per_day": 5,
    }
    saved = await client.patch("/api/v1/profile", json=answers, headers=headers)
    assert saved.status_code == 200, saved.text

    told = {
        tool: await _tool_result(client, llm_provider, headers, tool, message)
        for tool, message in {
            "get_profile_summary": "How many calories should I eat?",
            "get_today_targets": "How many calories should I eat?",
            "get_planned_week": "Plan my intervals today",
            "get_training_load": "Plan my intervals today",
        }.items()
    }
    assert "safe start" in (llm_provider.requests[-1].system or "")
    summary = told["get_profile_summary"]
    assert (summary["safe_start"], summary["diet"], summary["meals_per_day"]) == (True, "vegan", 5)
    assert told["get_planned_week"]["safe_start"] is True
    assert "spare_areas" not in told["get_planned_week"]  # an empty list would say "no injury"
    shown = (await client.get("/api/v1/planning/week", headers=headers)).json()
    assert shown["spare_areas"] == ["knee"]
    targets = (await client.get("/api/v1/nutrition/targets/today", headers=headers)).json()
    assert "no_weight_loss_now" in [r["code"] for r in targets["reasons"]]
    sent = json.dumps(told) + "".join(r.system or "" for r in llm_provider.requests)
    for secret in ("pregnan", "injur", "knee", "peanut", "lupin", "no_weight_loss_now"):
        assert secret not in sent


@pytest.mark.parametrize("cleared", [None, ["pregnancy_birth"]])
async def test_the_model_learns_of_no_weight_loss_goal_during_a_pregnancy(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider, cleared: list[str] | None
) -> None:
    headers = await _athlete(client)
    for goal in (await client.get("/api/v1/goals", headers=headers)).json():
        await client.patch(
            f"/api/v1/goals/{goal['id']}", json={"status": "abandoned"}, headers=headers
        )
    loss = {
        "goal_type": "lose_weight", "title": "Lighter", "target_weight_kg": 70,
        "priority": "primary",
    }  # fmt: skip
    created = await client.post("/api/v1/goals", json=loss, headers=headers)
    assert created.status_code == 201, created.text

    async def told() -> tuple[str, str, str]:
        answers = [
            await _tool_result(client, llm_provider, headers, tool, "Plan my intervals today")
            for tool in ("list_goals", "get_profile_summary", "get_planned_week")
        ]
        return json.dumps(answers[0]), json.dumps(answers[1]), answers[2]["goal"]

    goals, summary, planned = await told()
    assert "lose_weight" in goals
    assert "lose_weight" in summary
    assert planned == "lose_weight"

    health = {"health_points": ["pregnancy_birth"], "cleared_points": cleared}
    saved = await client.patch("/api/v1/profile", json=health, headers=headers)
    assert saved.status_code == 200, saved.text
    goals, summary, planned = await told()
    assert "lose_weight" not in goals + summary
    assert planned == "general_fitness"


@pytest.mark.parametrize("diet", ["halal", "kosher"])
async def test_a_diet_that_shows_a_belief_is_not_named_to_the_model(
    client: httpx.AsyncClient, llm_provider: ScriptedLLMProvider, diet: str
) -> None:
    headers = await _athlete(client)
    await client.patch("/api/v1/profile", json={"diet_type": diet}, headers=headers)
    told = await _tool_result(
        client, llm_provider, headers, "get_profile_summary", "How many calories should I eat?"
    )
    assert diet not in json.dumps(told)
    assert "own food rules" in told["diet"]


@pytest.mark.parametrize(
    ("points", "suggests"), [(None, True), ([], True), (["high_blood_pressure"], False)]
)
async def test_supplements_go_to_a_professional_with_any_health_point(
    client: httpx.AsyncClient,
    llm_provider: ScriptedLLMProvider,
    points: list[str] | None,
    suggests: bool,
) -> None:
    headers = await _athlete(client)
    answers = {"health_points": points, "cleared_points": points}  # cleared for training only
    await client.patch("/api/v1/profile", json=answers, headers=headers)
    llm_provider.responses.clear()
    llm_provider.responses.extend(
        [call("supplement_guidance", purposes=["strength_power"]), answer("ok")]
    )
    await client.post(
        "/api/v1/coach/chat", json={"message": "Which supplements help?"}, headers=headers
    )
    told = json.loads(llm_provider.requests[-1].messages[-1].content)
    assert bool(told["suggested"]) is suggests
    assert told["ask_a_professional"] or suggests
    assert all(entry["max_daily"] is None for entry in told["ask_a_professional"])
