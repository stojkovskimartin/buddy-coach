from __future__ import annotations

import asyncio
import uuid
from datetime import date, timedelta
from typing import Annotated, Any

import httpx
import pytest
from fastapi import Depends, FastAPI
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.db import get_session
from buddy_coach.core.deps import get_event_bus
from buddy_coach.core.events import EventBus
from buddy_coach.profile.deps import get_profile_service
from buddy_coach.profile.events import GoalChanged, ProfileUpdated
from buddy_coach.profile.service import ProfileService
from tests.support import VALID_PROFILE, RecordingEventBus, register_and_login

pytestmark = pytest.mark.integration

FUTURE = (date.today() + timedelta(days=200)).isoformat()


async def _with_profile(
    client: httpx.AsyncClient, email: str = "athlete@example.com"
) -> dict[str, str]:
    headers = await register_and_login(client, email)
    response = await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    assert response.status_code == 200, response.text
    return headers


async def _create_goal(
    client: httpx.AsyncClient, headers: dict[str, str], **fields: Any
) -> httpx.Response:
    body = {"goal_type": "general_fitness", "title": "Get fitter", **fields}
    return await client.post("/api/v1/goals", json=body, headers=headers)


async def test_profile_is_404_before_onboarding(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.get("/api/v1/profile", headers=headers)
    assert response.status_code == 404


async def test_put_creates_then_updates_profile(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _with_profile(client)
    updated = await client.put(
        "/api/v1/profile", json={**VALID_PROFILE, "weight_kg": 77.5}, headers=headers
    )
    assert updated.status_code == 200
    fetched = await client.get("/api/v1/profile", headers=headers)
    assert fetched.json()["weight_kg"] == 77.5
    assert sum(isinstance(e, ProfileUpdated) for e in event_bus.published) == 2


async def _put_profile(
    client: httpx.AsyncClient, headers: dict[str, str], **fields: Any
) -> httpx.Response:
    return await client.put("/api/v1/profile", json={**VALID_PROFILE, **fields}, headers=headers)


async def test_a_new_profile_has_no_daily_movement_and_no_open_setup(
    client: httpx.AsyncClient,
) -> None:
    """As an installed phone app saves it: it does not know the two fields."""
    headers = await _with_profile(client)
    profile = (await client.get("/api/v1/profile", headers=headers)).json()
    assert (profile["daily_movement"], profile["setup_open"]) == (None, False)


async def test_daily_movement_and_setup_stay_when_left_out_and_change_when_sent(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    first = await _put_profile(client, headers, daily_movement="partly_on_feet", setup_open=True)
    assert first.status_code == 200, first.text

    kept = (await _put_profile(client, headers, weight_kg=77)).json()
    assert (kept["weight_kg"], kept["daily_movement"], kept["setup_open"]) == (
        77,
        "partly_on_feet",
        True,
    )
    cleared = (await _put_profile(client, headers, daily_movement=None, setup_open=False)).json()
    assert (cleared["daily_movement"], cleared["setup_open"]) == (None, False)


@pytest.mark.parametrize("fields", [{"daily_movement": "lazy"}, {"setup_open": None}])
async def test_an_unknown_daily_movement_or_setup_is_refused(
    client: httpx.AsyncClient, fields: dict[str, Any]
) -> None:
    headers = await register_and_login(client)
    assert (await _put_profile(client, headers, **fields)).status_code == 422
    assert (await client.get("/api/v1/profile", headers=headers)).status_code == 404


async def test_minors_are_rejected(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.put(
        "/api/v1/profile",
        json={**VALID_PROFILE, "birth_year": date.today().year - 15},
        headers=headers,
    )
    assert response.status_code == 422
    assert response.json()["code"] == "validation_failed"


async def test_unknown_timezone_is_rejected(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.put(
        "/api/v1/profile", json={**VALID_PROFILE, "timezone": "Mars/Olympus"}, headers=headers
    )
    assert response.status_code == 422


async def test_weight_goal_must_point_in_the_right_direction(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)
    wrong = await _create_goal(client, headers, goal_type="lose_weight", target_weight_kg=85)
    assert (wrong.status_code, wrong.json()["code"]) == (422, "target_not_below_weight")
    assert "below your current weight" in wrong.json()["detail"]
    low = await _create_goal(client, headers, goal_type="gain_weight", target_weight_kg=60)
    assert (low.status_code, low.json()["code"]) == (422, "target_not_above_weight")
    right = await _create_goal(client, headers, goal_type="lose_weight", target_weight_kg=74)
    assert right.status_code == 201


async def test_endurance_goal_needs_date_and_sport(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)
    missing = await _create_goal(client, headers, goal_type="endurance_event", sport="running")
    assert missing.status_code == 422
    ok = await _create_goal(
        client,
        headers,
        goal_type="endurance_event",
        title="Half Ironman",
        sport="triathlon",
        target_date=FUTURE,
        event_distance_km=113,
    )
    assert ok.status_code == 201
    assert ok.json()["status"] == "active"


async def test_new_primary_goal_demotes_previous_primary(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _with_profile(client)
    first = (await _create_goal(client, headers, title="First")).json()
    second = (await _create_goal(client, headers, title="Second")).json()

    goals = {g["id"]: g for g in (await client.get("/api/v1/goals", headers=headers)).json()}
    assert goals[first["id"]]["priority"] == "secondary"
    assert goals[second["id"]]["priority"] == "primary"
    assert sum(isinstance(e, GoalChanged) for e in event_bus.published) == 2


async def test_goal_status_update_and_filter(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)
    goal = (await _create_goal(client, headers)).json()
    patched = await client.patch(
        f"/api/v1/goals/{goal['id']}", json={"status": "achieved"}, headers=headers
    )
    assert patched.status_code == 200
    active = await client.get("/api/v1/goals", params={"status": "active"}, headers=headers)
    achieved = await client.get("/api/v1/goals", params={"status": "achieved"}, headers=headers)
    assert active.json() == []
    assert [g["id"] for g in achieved.json()] == [goal["id"]]


async def test_reactivating_a_primary_goal_keeps_one_active_primary(
    client: httpx.AsyncClient,
) -> None:
    headers = await _with_profile(client)
    old = (await _create_goal(client, headers, title="Old")).json()
    await client.patch(f"/api/v1/goals/{old['id']}", json={"status": "abandoned"}, headers=headers)
    new = (await _create_goal(client, headers, title="New")).json()

    reactivated = await client.patch(
        f"/api/v1/goals/{old['id']}", json={"status": "active"}, headers=headers
    )
    assert reactivated.status_code == 200
    goals = (await client.get("/api/v1/goals", params={"status": "active"}, headers=headers)).json()
    primaries = [g for g in goals if g["priority"] == "primary"]
    assert [g["id"] for g in primaries] == [old["id"]]
    assert {g["id"] for g in goals} == {old["id"], new["id"]}


async def test_users_cannot_touch_each_others_goals(client: httpx.AsyncClient) -> None:
    owner = await _with_profile(client, "owner@example.com")
    goal = (await _create_goal(client, owner)).json()
    intruder = await register_and_login(client, "intruder@example.com")

    patch = await client.patch(
        f"/api/v1/goals/{goal['id']}", json={"status": "abandoned"}, headers=intruder
    )
    assert patch.status_code == 404
    listed = await client.get("/api/v1/goals", headers=intruder)
    assert listed.json() == []


async def test_concurrent_first_profile_saves_do_not_fail(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    responses = await asyncio.gather(
        *(
            client.put(
                "/api/v1/profile", json={**VALID_PROFILE, "weight_kg": 70 + i}, headers=headers
            )
            for i in range(4)
        )
    )
    assert [r.status_code for r in responses] == [200] * 4


async def test_concurrent_primary_goals_keep_exactly_one_primary(
    client: httpx.AsyncClient,
) -> None:
    headers = await _with_profile(client)
    responses = await asyncio.gather(
        *(_create_goal(client, headers, title=f"Goal {i}") for i in range(5))
    )
    assert [r.status_code for r in responses] == [201] * 5
    goals = (await client.get("/api/v1/goals", params={"status": "active"}, headers=headers)).json()
    assert sum(g["priority"] == "primary" for g in goals) == 1


async def test_timezone_for_other_modules(
    client: httpx.AsyncClient, app: FastAPI, event_bus: RecordingEventBus
) -> None:
    headers = await register_and_login(client)
    user_id = uuid.UUID((await client.get("/api/v1/users/me", headers=headers)).json()["id"])
    async with app.state.db.session_factory() as session:
        service = ProfileService(session, event_bus)
        assert await service.timezone_for(user_id) is None
    await client.put(
        "/api/v1/profile", json={**VALID_PROFILE, "timezone": "America/New_York"}, headers=headers
    )
    async with app.state.db.session_factory() as session:
        service = ProfileService(session, event_bus)
        assert await service.timezone_for(user_id) == "America/New_York"


async def test_an_active_goal_is_corrected(
    client: httpx.AsyncClient, event_bus: RecordingEventBus
) -> None:
    headers = await _with_profile(client)
    goal = (
        await _create_goal(
            client,
            headers,
            goal_type="endurance_event",
            title="Half marathon",
            sport="running",
            target_date=FUTURE,
            event_distance_km=21.1,
        )
    ).json()
    later = (date.today() + timedelta(days=300)).isoformat()
    event_bus.published.clear()
    edited = await client.patch(
        f"/api/v1/goals/{goal['id']}",
        json={"title": "Marathon", "event_distance_km": 42.2, "target_date": later},
        headers=headers,
    )
    assert edited.status_code == 200, edited.text
    body = edited.json()
    assert (body["title"], body["event_distance_km"], body["target_date"]) == (
        "Marathon",
        42.2,
        later,
    )
    assert (body["goal_type"], body["priority"], body["status"], body["sport"]) == (
        "endurance_event",
        "primary",
        "active",
        "running",
    )
    assert [type(e) for e in event_bus.published] == [GoalChanged]
    cleared = await client.patch(
        f"/api/v1/goals/{goal['id']}", json={"event_distance_km": None}, headers=headers
    )
    assert cleared.json()["event_distance_km"] is None


@pytest.mark.parametrize(
    ("goal", "edit"),
    [
        ({}, {}),
        ({}, {"title": ""}),
        ({}, {"title": None}),
        ({}, {"status": None}),
        ({}, {"title": "x" * 121}),
        ({}, {"target_date": date.today().isoformat()}),
        ({}, {"target_date": (date.today() + timedelta(days=4 * 365)).isoformat()}),
        ({}, {"target_weight_kg": 70}),  # only weight goals
        ({}, {"event_distance_km": 10}),  # only endurance events
        ({"goal_type": "lose_weight", "target_weight_kg": 74}, {"target_weight_kg": 85}),
        ({"goal_type": "lose_weight", "target_weight_kg": 74}, {"target_weight_kg": None}),
        (
            {"goal_type": "endurance_event", "sport": "running", "target_date": FUTURE},
            {"target_date": None},
        ),
        (
            {"goal_type": "endurance_event", "sport": "running", "target_date": FUTURE},
            {"sport": "hiking"},
        ),
    ],
)
async def test_goal_edits_follow_the_rules_of_a_new_goal(
    client: httpx.AsyncClient, goal: dict[str, Any], edit: dict[str, Any]
) -> None:
    headers = await _with_profile(client)
    created = await _create_goal(client, headers, **goal)
    assert created.status_code == 201, created.text
    response = await client.patch(
        f"/api/v1/goals/{created.json()['id']}", json=edit, headers=headers
    )
    assert response.status_code == 422
    [unchanged] = (await client.get("/api/v1/goals", headers=headers)).json()
    assert unchanged == created.json()


async def test_an_unchanged_weight_target_is_not_checked_again(
    client: httpx.AsyncClient,
) -> None:
    headers = await _with_profile(client)  # 79 kg
    goal = (
        await _create_goal(client, headers, goal_type="lose_weight", target_weight_kg=76)
    ).json()
    # The athlete now weighs less than the target: renaming the goal still works.
    lighter = await client.put(
        "/api/v1/profile", json={**VALID_PROFILE, "weight_kg": 75}, headers=headers
    )
    assert lighter.status_code == 200
    renamed = await client.patch(
        f"/api/v1/goals/{goal['id']}", json={"title": "Race weight"}, headers=headers
    )
    assert renamed.status_code == 200
    assert renamed.json()["target_weight_kg"] == 76
    moved = await client.patch(
        f"/api/v1/goals/{goal['id']}", json={"target_weight_kg": 77}, headers=headers
    )
    assert moved.status_code == 422


async def test_an_unchanged_past_target_date_is_not_checked_again(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    headers = await _with_profile(client)
    goal = (await _create_goal(client, headers, target_date=FUTURE)).json()
    # Days later, the target date has passed (the service's today is moved past it).
    passed = date.fromisoformat(FUTURE) + timedelta(days=1)

    def later(
        session: Annotated[AsyncSession, Depends(get_session)],
        events: Annotated[EventBus, Depends(get_event_bus)],
    ) -> ProfileService:
        return ProfileService(session, events, today=lambda: passed)

    app.dependency_overrides[get_profile_service] = later
    try:
        renamed = await client.patch(
            f"/api/v1/goals/{goal['id']}", json={"title": "Still going"}, headers=headers
        )
        assert renamed.status_code == 200
        same = await client.patch(
            f"/api/v1/goals/{goal['id']}", json={"target_date": FUTURE}, headers=headers
        )
        assert same.status_code == 422  # sent again: checked against today
    finally:
        app.dependency_overrides.pop(get_profile_service, None)


async def test_achieved_and_abandoned_goals_are_reactivated_before_editing(
    client: httpx.AsyncClient,
) -> None:
    headers = await _with_profile(client)
    goal = (await _create_goal(client, headers)).json()
    path = f"/api/v1/goals/{goal['id']}"
    for status_ in ("achieved", "abandoned"):
        assert (
            await client.patch(path, json={"status": status_}, headers=headers)
        ).status_code == 200
        refused = await client.patch(path, json={"title": "Renamed"}, headers=headers)
        assert refused.status_code == 409
        assert refused.json()["code"] == "goal_not_active"
    both = await client.patch(path, json={"status": "active", "title": "Back"}, headers=headers)
    assert both.status_code == 409  # fields are checked against the stored status
    assert (await client.patch(path, json={"status": "active"}, headers=headers)).status_code == 200
    renamed = await client.patch(path, json={"title": "Back"}, headers=headers)
    assert renamed.json()["title"] == "Back"
    done = await client.patch(path, json={"title": "Done", "status": "achieved"}, headers=headers)
    assert (done.json()["title"], done.json()["status"]) == ("Done", "achieved")


async def test_an_edit_never_changes_the_main_goal(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)
    first = (await _create_goal(client, headers, title="First")).json()
    second = (await _create_goal(client, headers, title="Second")).json()
    await client.patch(f"/api/v1/goals/{first['id']}", json={"title": "Renamed"}, headers=headers)
    goals = {g["id"]: g for g in (await client.get("/api/v1/goals", headers=headers)).json()}
    assert goals[first["id"]]["priority"] == "secondary"
    assert goals[second["id"]]["priority"] == "primary"
    # Priority and type are not fields of an edit: they are ignored.
    ignored = await client.patch(
        f"/api/v1/goals/{first['id']}",
        json={"title": "Renamed", "priority": "primary", "goal_type": "strength"},
        headers=headers,
    )
    assert (ignored.json()["priority"], ignored.json()["goal_type"]) == (
        "secondary",
        "general_fitness",
    )


async def test_users_cannot_edit_each_others_goals(client: httpx.AsyncClient) -> None:
    owner = await _with_profile(client, "owner@example.com")
    goal = (await _create_goal(client, owner)).json()
    intruder = await _with_profile(client, "intruder@example.com")
    path = f"/api/v1/goals/{goal['id']}"
    assert (await client.patch(path, json={"title": "Mine"}, headers=intruder)).status_code == 404
    assert (await client.patch(path, json={"title": "Mine"})).status_code == 401
    [unchanged] = (await client.get("/api/v1/goals", headers=owner)).json()
    assert unchanged["title"] == goal["title"]


async def test_setting_an_active_main_goal_active_again_keeps_it_the_main_goal(
    client: httpx.AsyncClient,
) -> None:
    headers = await _with_profile(client)
    goal = (await _create_goal(client, headers)).json()
    again = await client.patch(
        f"/api/v1/goals/{goal['id']}", json={"status": "active"}, headers=headers
    )
    assert again.status_code == 200
    assert (again.json()["status"], again.json()["priority"]) == ("active", "primary")
    [stored] = (await client.get("/api/v1/goals", headers=headers)).json()
    assert stored["priority"] == "primary"
