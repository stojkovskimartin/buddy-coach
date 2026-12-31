"""Nutrition targets with a frozen clock: 2026-11-18 23:30 UTC, already 19 Nov in Zurich."""

from __future__ import annotations

from collections.abc import Callable, Collection, Iterator, Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI

from buddy_coach.core.deps import get_clock
from tests.support import VALID_PROFILE, make_settings, register_and_login

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)
URL = "/api/v1/nutrition/targets/today"
ASSUMED = {"code": "movement_assumed", "kcal": None, "minutes": None}


@pytest.fixture(autouse=True)
def frozen_clock(app: FastAPI) -> Iterator[None]:
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    yield
    app.dependency_overrides.pop(get_clock, None)


async def test_targets_need_a_profile(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.get(URL, headers=headers)
    assert response.status_code == 404
    assert "profile" in response.json()["detail"]


async def test_targets_follow_the_main_goal(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)

    maintain = (await client.get(URL, headers=headers)).json()
    assert maintain["day"] == "2026-11-19"
    assert maintain["goal"] == "maintain"
    assert maintain["kcal"] == maintain["maintenance_kcal"]

    created = await client.post(
        "/api/v1/goals",
        json={
            "goal_type": "lose_weight",
            "title": "Race weight",
            "target_weight_kg": 76,
            "target_date": "2027-03-01",
            "priority": "primary",
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    lose = (await client.get(URL, headers=headers)).json()
    assert lose["goal"] == "lose"
    assert lose["kcal"] < maintain["kcal"]
    assert lose["protein_g"] > maintain["protein_g"]


async def _goal(
    client: httpx.AsyncClient, headers: dict[str, str], **fields: object
) -> dict[str, object]:
    body = {
        "goal_type": "lose_weight",
        "title": "Race weight",
        "target_weight_kg": 76,
        "target_date": "2027-03-01",
        "priority": "primary",
        **fields,
    }
    created = await client.post("/api/v1/goals", json=body, headers=headers)
    assert created.status_code == 201, created.text
    goal: dict[str, object] = created.json()
    return goal


@pytest.mark.parametrize("case", ["secondary", "abandoned", "endurance"])
async def test_only_an_active_primary_weight_goal_changes_intake(
    client: httpx.AsyncClient, case: str
) -> None:
    headers = await register_and_login(client)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    if case == "secondary":
        await _goal(client, headers, priority="secondary")
    elif case == "abandoned":
        goal = await _goal(client, headers)
        response = await client.patch(
            f"/api/v1/goals/{goal['id']}", json={"status": "abandoned"}, headers=headers
        )
        assert response.status_code == 200
    else:
        await _goal(
            client,
            headers,
            goal_type="endurance_event",
            title="Zurich Marathon",
            sport="running",
            target_weight_kg=None,
            event_distance_km=42.2,
        )
    targets = (await client.get(URL, headers=headers)).json()
    assert targets["goal"] == "maintain"
    assert targets["kcal"] == targets["maintenance_kcal"]


async def test_targets_say_training_is_estimated(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    targets = (await client.get(URL, headers=headers)).json()
    assert targets["training_kcal_estimated"] is True
    assert targets["reasons"] == [
        {"code": "training_planned", "kcal": 222, "minutes": 43},
        ASSUMED,
    ]


async def test_targets_need_authentication(client: httpx.AsyncClient) -> None:
    assert (await client.get(URL)).status_code == 401


async def _targets(client: httpx.AsyncClient, headers: dict[str, str]) -> dict[str, Any]:
    response = await client.get(URL, headers=headers)
    assert response.status_code == 200, response.text
    targets: dict[str, Any] = response.json()
    return targets


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    return headers


RUN = {"activity": "running", "started_at": "2026-11-19T00:00:00+01:00", "duration_min": 60}
"""Midnight in Zurich: the first moment of the athlete's 19 Nov, still 18 Nov in UTC."""


async def test_a_logged_workout_replaces_the_estimate_until_it_is_edited_or_deleted(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    planned = await _targets(client, headers)

    run = (await client.post("/api/v1/workouts", json=RUN, headers=headers)).json()
    logged = await _targets(client, headers)
    assert logged["training_kcal_estimated"] is False
    assert logged["reasons"] == [
        {"code": "training_logged", "kcal": 516, "minutes": 60},
        ASSUMED,
    ]
    assert logged["kcal"] - planned["kcal"] == pytest.approx(516 - 222, abs=1)
    assert logged["carbs_g"] > planned["carbs_g"]

    edited = await client.patch(
        f"/api/v1/workouts/{run['id']}", json={"duration_min": 90}, headers=headers
    )
    assert edited.status_code == 200
    assert (await _targets(client, headers))["reasons"] == [
        {"code": "training_logged", "kcal": 775, "minutes": 90},
        ASSUMED,
    ]

    assert (
        await client.delete(f"/api/v1/workouts/{run['id']}", headers=headers)
    ).status_code == 204
    assert await _targets(client, headers) == planned


@pytest.mark.parametrize(("second", "kcal"), [("running", 414), ("strength", 233)])
async def test_two_workouts_typed_in_a_minute_apart_both_count(
    client: httpx.AsyncClient, second: str, kcal: int
) -> None:
    headers = await _athlete(client)
    for activity, minutes, start in (("strength", 60, "00:00"), (second, 30, "00:01")):
        workout = {
            "activity": activity,
            "duration_min": minutes,
            "started_at": f"2026-11-19T{start}:00+01:00",
        }
        assert (
            await client.post("/api/v1/workouts", json=workout, headers=headers)
        ).status_code == 201
    assert (await _targets(client, headers))["reasons"] == [
        {"code": "training_logged", "kcal": kcal, "minutes": 90},
        ASSUMED,
    ]


async def test_a_workout_of_yesterday_or_of_someone_else_changes_nothing_today(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    planned = await _targets(client, headers)
    yesterday = {**RUN, "started_at": "2026-11-18T23:59:00+01:00"}
    created = await client.post("/api/v1/workouts", json=yesterday, headers=headers)
    assert created.json()["day"] == "2026-11-18"
    other = await _athlete(client, "other@example.com")
    assert (await client.post("/api/v1/workouts", json=RUN, headers=other)).status_code == 201
    assert await _targets(client, headers) == planned


async def test_an_imported_workout_counts_the_devices_calories_once(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    ride = {**RUN, "activity": "cycling", "kcal": 600}
    imported = await client.post(
        "/api/v1/workouts/import",
        json={
            "workouts": [
                {**ride, "source": "apple_health", "external_id": "a"},
                {**ride, "source": "polar", "external_id": "p", "duration_min": 58, "kcal": 640},
            ]
        },
        headers=headers,
    )
    assert imported.json()["created"] == 2
    assert (await _targets(client, headers))["reasons"] == [
        {"code": "training_logged", "kcal": 450, "minutes": 60},
        {"code": "same_workout", "kcal": None, "minutes": None},
        ASSUMED,
    ]


async def test_daily_movement_from_the_profile_changes_the_target(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    before = await _targets(client, headers)
    await client.put(
        "/api/v1/profile",
        json={**VALID_PROFILE, "daily_movement": "mostly_on_feet"},
        headers=headers,
    )
    after = await _targets(client, headers)
    assert after["kcal"] - before["kcal"] == pytest.approx(0.5 * 1792.5, abs=1)
    assert after["reasons"][1] == {
        "code": "movement_mostly_on_feet",
        "kcal": None,
        "minutes": None,
    }


async def test_adaptive_maintenance_uses_completed_days_and_morning_weight(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    before = await _targets(client, headers)
    # 15 completed days before 2026-11-19 (2026-11-04..2026-11-18).
    for offset in range(1, 16):
        day = date(2026, 11, 19) - timedelta(days=offset)
        meal = await client.post(
            "/api/v1/meals/entries",
            json={
                "day": day.isoformat(),
                "meal": "lunch",
                "name": "Pasta",
                "grams": 700,
                "kcal": 2950,
                "protein_g": 120,
                "carbs_g": 400,
                "fat_g": 90,
            },
            headers=headers,
        )
        assert meal.status_code == 201, meal.text
        morning = await client.post(
            "/api/v1/body/weights",
            json={"measured_at": f"{day.isoformat()}T07:00:00+01:00", "weight_kg": 79},
            headers=headers,
        )
        assert morning.status_code == 201, morning.text
        # Evening weigh-in with a drifting value must not double-weight or shift the morning slope.
        evening = await client.post(
            "/api/v1/body/weights",
            json={
                "measured_at": f"{day.isoformat()}T20:00:00+01:00",
                "weight_kg": 80 + offset * 0.2,
            },
            headers=headers,
        )
        assert evening.status_code == 201, evening.text
    # A 0-kcal entry inside the weight window (day 16 with a weigh-in) must be ignored.
    water_day = date(2026, 11, 19) - timedelta(days=16)
    water_weight = await client.post(
        "/api/v1/body/weights",
        json={"measured_at": f"{water_day.isoformat()}T07:00:00+01:00", "weight_kg": 79},
        headers=headers,
    )
    assert water_weight.status_code == 201, water_weight.text
    zero = await client.post(
        "/api/v1/meals/entries",
        json={
            "day": water_day.isoformat(),
            "meal": "snack",
            "name": "Water",
            "grams": 500,
            "kcal": 0,
            "protein_g": 0,
            "carbs_g": 0,
            "fat_g": 0,
        },
        headers=headers,
    )
    assert zero.status_code == 201, zero.text

    after = await _targets(client, headers)
    assert after["maintenance_kcal"] == 2950
    assert after["maintenance_kcal"] != before["maintenance_kcal"]
    assert not after["training_kcal_estimated"]
    assert after["reasons"] == [{"code": "measured_maintenance", "kcal": None, "minutes": None}]


async def test_coach_targets_tool_excludes_withings_weights_from_adaptive_maintenance(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    for offset in range(1, 29):
        day = date(2026, 11, 19) - timedelta(days=offset)
        meal = await client.post(
            "/api/v1/meals/entries",
            json={
                "day": day.isoformat(),
                "meal": "lunch",
                "name": "Pasta",
                "grams": 700,
                "kcal": 2950,
                "protein_g": 120,
                "carbs_g": 400,
                "fat_g": 90,
            },
            headers=headers,
        )
        assert meal.status_code == 201, meal.text
    # Connect fake Withings: seeds >20 Withings weigh-ins through the real integration flow.
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        integrations_key=Fernet.generate_key().decode(),
        fake_providers=True,
    )
    started = await client.post("/api/v1/integrations/withings/connect", headers=headers)
    query = {k: v[0] for k, v in parse_qs(urlsplit(started.json()["authorize_url"]).query).items()}
    done = await client.post("/api/v1/integrations/withings/callback", json=query, headers=headers)
    assert done.status_code == 200, done.text
    assert done.json()["created"] > 20

    app_targets = await _targets(client, headers)
    assert app_targets["reasons"] == [
        {"code": "measured_maintenance", "kcal": None, "minutes": None}
    ]

    consent = await client.put(
        "/api/v1/privacy/consents/ai_coach", json={"granted": True, "version": 2}, headers=headers
    )
    assert consent.status_code == 200
    reply = await client.post(
        "/api/v1/coach/chat",
        json={"message": "How many calories should I eat today?"},
        headers=headers,
    )
    assert reply.status_code == 200, reply.text
    body = reply.json()
    # Verify get_today_targets actually ran and fell back to formula instead of Withings adaptive.
    assert "get_today_targets" in body["tools_used"]
    assert "training_planned" in body["reply"]
    assert "measured_maintenance" not in body["reply"]


async def _diary(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    kcal_on: Callable[[int], int],
    *,
    weight_on: Callable[[int], float] = lambda _: 79,
    weighed: Collection[int] = range(1, 29),
) -> None:
    """28 completed days before 2026-11-19 with one entry and one morning weight each; the
    functions get the number of days before today."""
    for offset in range(1, 29):
        day = (date(2026, 11, 19) - timedelta(days=offset)).isoformat()
        entry = {
            "day": day,
            "meal": "lunch",
            "name": "Food",
            "grams": 800,
            "kcal": kcal_on(offset),
            "protein_g": 10,
            "carbs_g": 20,
            "fat_g": 5,
        }
        meal = await client.post("/api/v1/meals/entries", json=entry, headers=headers)
        assert meal.status_code == 201, meal.text
        if offset not in weighed:
            continue
        weight = await client.post(
            "/api/v1/body/weights",
            json={"measured_at": f"{day}T07:00:00+01:00", "weight_kg": weight_on(offset)},
            headers=headers,
        )
        assert weight.status_code == 201, weight.text


MEASURED = {"code": "measured_maintenance", "kcal": None, "minutes": None}


async def test_days_with_only_a_snack_logged_do_not_lower_the_target(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    await _goal(client, headers)
    formula = await _targets(client, headers)
    await _diary(client, headers, lambda n: 300 if n % 2 else 2900)
    assert await _targets(client, headers) == formula


async def test_a_few_incomplete_days_are_left_out_of_the_measured_maintenance(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    await _diary(client, headers, lambda n: 300 if n % 7 == 0 else 2900)
    targets = await _targets(client, headers)
    assert targets["maintenance_kcal"] == 2900
    assert targets["reasons"] == [MEASURED]


@pytest.mark.parametrize("loss_per_day", [0.0, 0.1])
async def test_eating_below_resting_energy_is_never_a_reason_to_eat_less(
    client: httpx.AsyncClient, loss_per_day: float
) -> None:
    headers = await _athlete(client)
    await _goal(client, headers)
    formula = await _targets(client, headers)
    await _diary(client, headers, lambda _: 1500, weight_on=lambda n: 79 + loss_per_day * n)
    assert (await _targets(client, headers))["kcal"] >= formula["kcal"]


@pytest.mark.parametrize(
    "weighed",
    [
        (28, 1),
        (28, 21, 14, 1),
        (28, *range(13, 0, -1)),
        (20, *range(13, 0, -1)),
        range(14, 0, -1),
    ],
)
async def test_a_dehydrated_first_weigh_in_does_not_lower_the_target(
    client: httpx.AsyncClient, weighed: Sequence[int]
) -> None:
    """Few weigh-ins, less than three weeks of them or a gap after the first: water would decide."""
    headers = await _athlete(client)
    await _goal(client, headers)
    formula = await _targets(client, headers)
    await _diary(
        client,
        headers,
        lambda _: 2550,
        weight_on=lambda n: 77.5 if n == weighed[0] else 79,
        weighed=weighed,
    )
    assert await _targets(client, headers) == formula


async def test_measured_maintenance_adds_only_training_beyond_the_usual(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    await _diary(client, headers, lambda _: 2900)
    without = await _targets(client, headers)
    run = (await client.post("/api/v1/workouts", json=RUN, headers=headers)).json()
    # Nothing trained in the measured weeks: the whole run comes on top (516 kcal, ADR-0023).
    first = await _targets(client, headers)
    assert first["maintenance_kcal"] == 2900 + 516
    assert first["training_kcal_estimated"] is False
    assert first["reasons"] == [{"code": "training_logged", "kcal": 516, "minutes": 60}, MEASURED]
    # The same run on every second day is the usual training: nothing is left to add.
    for offset in range(2, 29, 2):
        day = date(2026, 11, 19) - timedelta(days=offset)
        usual = {**RUN, "started_at": f"{day.isoformat()}T18:00:00+01:00"}
        assert (
            await client.post("/api/v1/workouts", json=usual, headers=headers)
        ).status_code == 201
    assert await _targets(client, headers) == without
    longer = await client.patch(
        f"/api/v1/workouts/{run['id']}", json={"duration_min": 90}, headers=headers
    )
    assert longer.status_code == 200
    second = await _targets(client, headers)
    assert second["kcal"] - without["kcal"] == 258
    assert second["reasons"] == [{"code": "training_logged", "kcal": 258, "minutes": 90}, MEASURED]
    # Less than the usual never lowers the target.
    short = await client.patch(
        f"/api/v1/workouts/{run['id']}", json={"duration_min": 20}, headers=headers
    )
    assert short.status_code == 200
    assert await _targets(client, headers) == without


async def test_micronutrients_reference_returns_sex_specific_codes(
    client: httpx.AsyncClient,
) -> None:
    male_headers = await _athlete(client, "male@example.com")
    male = (await client.get("/api/v1/nutrition/micronutrients", headers=male_headers)).json()
    assert male["sex"] == "male"
    by_code = {item["nutrient"]: item for item in male["items"]}
    assert by_code["iron"] == {
        "nutrient": "iron",
        "daily_reference": 11.0,
        "unit": "mg",
        "upper_limit": None,
        "upper_limit_scope": None,
    }
    assert by_code["magnesium"]["daily_reference"] == 350.0
    assert by_code["magnesium"]["upper_limit"] == 250.0
    assert by_code["magnesium"]["upper_limit_scope"] == "supplements_only"
    assert by_code["vitamin_d"]["upper_limit_scope"] == "all_sources"

    female_headers = await register_and_login(client, "female@example.com")
    await client.put(
        "/api/v1/profile", json={**VALID_PROFILE, "sex": "female"}, headers=female_headers
    )
    female = (await client.get("/api/v1/nutrition/micronutrients", headers=female_headers)).json()
    assert female["sex"] == "female"
    female_by_code = {item["nutrient"]: item for item in female["items"]}
    assert female_by_code["iron"]["daily_reference"] == 16.0
    assert female_by_code["magnesium"]["daily_reference"] == 300.0
    assert female_by_code["zinc"]["daily_reference"] == 8.0


async def test_micronutrients_requires_onboarding(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client, "new@example.com")
    response = await client.get("/api/v1/nutrition/micronutrients", headers=headers)
    assert response.status_code == 404


async def test_micronutrients_requires_health_data_consent(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client, "noconsent@example.com")
    revoked = await client.put(
        "/api/v1/privacy/consents/health_data", json={"granted": False}, headers=headers
    )
    assert revoked.status_code == 200
    response = await client.get("/api/v1/nutrition/micronutrients", headers=headers)
    assert response.status_code == 403
