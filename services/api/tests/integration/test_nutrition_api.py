"""Nutrition targets with a frozen clock: 2026-11-18 23:30 UTC, already 19 Nov in Zurich."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from buddy_coach.core.deps import get_clock
from tests.support import VALID_PROFILE, register_and_login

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
