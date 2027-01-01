from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any

import httpx
import pytest
from fastapi import Depends, FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.clock import local_date, utcnow
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import get_event_bus
from buddy_coach.core.events import EventBus
from buddy_coach.profile.deps import get_profile_service
from buddy_coach.profile.events import GoalChanged, ProfileUpdated
from buddy_coach.profile.repository import ProfileRepository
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


PROFILE = "/api/v1/profile"


async def _patch(
    client: httpx.AsyncClient, headers: dict[str, str], **fields: Any
) -> httpx.Response:
    return await client.patch(PROFILE, json=fields, headers=headers)


@pytest.mark.parametrize(
    "fields",
    [
        {"locale": "mk"},
        {"daily_movement": "physical_work"},
        {"daily_movement": None},
        {"setup_open": False},
        {"weight_kg": 77.5, "height_cm": 183},
    ],
)
async def test_patch_changes_only_the_fields_sent(
    client: httpx.AsyncClient, event_bus: RecordingEventBus, fields: dict[str, Any]
) -> None:
    headers = await register_and_login(client)
    stored = (
        await _put_profile(client, headers, daily_movement="partly_on_feet", setup_open=True)
    ).json()
    event_bus.published.clear()

    changed = await _patch(client, headers, **fields)

    assert changed.status_code == 200, changed.text
    expected = {**stored, **fields, "updated_at": changed.json()["updated_at"]}
    assert changed.json() == expected
    assert (await client.get(PROFILE, headers=headers)).json() == expected
    assert [type(e) for e in event_bus.published] == [ProfileUpdated]


@pytest.mark.parametrize(
    "fields",
    [
        {},
        {"unknown": 1},
        {"birth_year": date.today().year - 15},
        {"birth_year": 1900},
        {"height_cm": 99},
        {"weight_kg": 301},
        {"available_days_per_week": 8},
        {"minutes_per_session": 9},
        {"timezone": "Mars/Olympus"},
        {"locale": "english"},
        {"daily_movement": "lazy"},
        {"setup_open": None},
        {"weight_kg": None},
        {"locale": "mk", "sex": None},
    ],
)
async def test_patch_follows_the_rules_of_a_new_profile(
    client: httpx.AsyncClient, event_bus: RecordingEventBus, fields: dict[str, Any]
) -> None:
    headers = await _with_profile(client)
    stored = (await client.get(PROFILE, headers=headers)).json()
    event_bus.published.clear()
    assert (await _patch(client, headers, **fields)).status_code == 422
    assert (await client.get(PROFILE, headers=headers)).json() == stored
    assert event_bus.published == []


async def test_patch_needs_a_login_and_a_profile_and_touches_no_one_elses(
    client: httpx.AsyncClient,
) -> None:
    owner = await _with_profile(client)
    other = await register_and_login(client, "other@example.com")
    assert (await _patch(client, {}, locale="mk")).status_code == 401
    assert (await _patch(client, other, locale="mk")).status_code == 404
    assert (await client.get(PROFILE, headers=other)).status_code == 404  # none was created
    assert (await client.get(PROFILE, headers=owner)).json()["locale"] == "en"


async def test_patches_of_different_fields_at_once_all_survive(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)
    changes: dict[str, Any] = {
        "locale": "mk",
        "daily_movement": "mostly_sitting",
        "setup_open": True,
        "height_cm": 183,
        "coach_style": "strict",
    }
    responses = await asyncio.gather(
        *(_patch(client, headers, **{name: value}) for name, value in changes.items())
    )
    assert [r.status_code for r in responses] == [200] * len(changes)
    stored = (await client.get(PROFILE, headers=headers)).json()
    assert {name: stored[name] for name in changes} == changes


async def _import_weight(
    client: httpx.AsyncClient, headers: dict[str, str], kg: float
) -> httpx.Response:
    weight = {
        "source": "health_connect",
        "external_id": "w1",
        "measured_at": (datetime.now(UTC) - timedelta(hours=1)).isoformat(),
        "weight_kg": kg,
    }
    return await client.post(
        "/api/v1/body/weights/import", json={"weights": [weight]}, headers=headers
    )


async def _weight_and_source(app: FastAPI) -> tuple[float, str | None]:
    async with app.state.db.session_factory() as session:
        rows = await session.execute(text("SELECT weight_kg, weight_source FROM profile_profiles"))
        weight, source = rows.one()
        return weight, source


async def test_a_patched_weight_keeps_its_source_only_when_it_is_unchanged(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    headers = await _with_profile(client)
    assert (await _import_weight(client, headers, 77.64)).status_code == 200
    await _patch(client, headers, locale="mk")
    assert await _weight_and_source(app) == (77.64, "health_connect")
    await _patch(client, headers, weight_kg=77.6)  # as a form rounds it
    assert await _weight_and_source(app) == (77.6, "health_connect")
    await _patch(client, headers, weight_kg=80)
    assert await _weight_and_source(app) == (80, None)


async def test_the_export_says_where_the_weight_comes_from(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)

    async def exported() -> str | None:
        data = (await client.get("/api/v1/privacy/export", headers=headers)).json()
        return str(source) if (source := data["profile"]["weight_source"]) else None

    assert await exported() is None  # typed in
    await _import_weight(client, headers, 77.64)
    assert await exported() == "health_connect"


async def test_a_patch_next_to_a_weight_import_keeps_both(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    headers = await _with_profile(client)
    imported, patched = await asyncio.gather(
        _import_weight(client, headers, 77.4), _patch(client, headers, locale="mk")
    )
    assert (imported.status_code, patched.status_code) == (200, 200)
    assert (await client.get(PROFILE, headers=headers)).json()["locale"] == "mk"
    assert await _weight_and_source(app) == (77.4, "health_connect")


async def test_a_weight_import_waits_for_a_weight_being_changed(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    """Weight and source always belong together: the import must not go by the weight from before
    the other change, or it would call the typed-in 80 kg a measured one."""
    headers = await _with_profile(client)  # 79 kg, typed in
    user_id = uuid.UUID((await client.get("/api/v1/users/me", headers=headers)).json()["id"])
    async with app.state.db.session_factory() as session, app.state.db.session_factory() as watch:
        profile = await ProfileRepository(session).lock_profile(user_id)
        assert profile is not None
        profile.weight_kg = 80
        await session.flush()
        importing = asyncio.create_task(_import_weight(client, headers, 79))
        waiting = text(
            "SELECT count(*) FROM pg_stat_activity"
            " WHERE datname = current_database() AND wait_event_type = 'Lock'"
        )
        async with asyncio.timeout(20):
            while not (await watch.execute(waiting)).scalar_one():
                await watch.rollback()
                await asyncio.sleep(0.01)
        assert not importing.done()
        await session.commit()
        assert (await importing).status_code == 200
    assert await _weight_and_source(app) == (79, "health_connect")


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


@pytest.mark.parametrize("days_ago", [0, 1, 40])
async def test_the_date_of_a_race_stays_once_its_day_has_come(
    client: httpx.AsyncClient, app: FastAPI, days_ago: int
) -> None:
    """Moving it to the next race would make the plan forget the one just run."""
    headers = await _with_profile(client)
    created = await _create_goal(
        client,
        headers,
        goal_type="endurance_event",
        sport="running",
        target_weight_kg=None,
        target_date=FUTURE,
    )
    goal = created.json()
    today = local_date(utcnow(), VALID_PROFILE["timezone"])
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE profile_goals SET target_date = :day"),
            {"day": today - timedelta(days=days_ago)},
        )
    url = f"/api/v1/goals/{goal['id']}"
    moved = await client.patch(url, json={"target_date": FUTURE}, headers=headers)
    assert moved.status_code == 422
    assert moved.json()["reason"] == "goal_date_reached"
    assert "new goal" in moved.json()["detail"]
    renamed = await client.patch(url, json={"title": "Bern Marathon"}, headers=headers)
    assert renamed.status_code == 200


async def test_the_date_of_a_weight_goal_can_move_after_it_has_passed(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    headers = await _with_profile(client)
    goal = (await _create_goal(client, headers, target_date=FUTURE)).json()
    async with app.state.db.engine.begin() as conn:
        await conn.execute(text("UPDATE profile_goals SET target_date = '2026-01-01'"))
    moved = await client.patch(
        f"/api/v1/goals/{goal['id']}", json={"target_date": FUTURE}, headers=headers
    )
    assert moved.status_code == 200, moved.text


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


ANSWERS: dict[str, Any] = {
    "health_points": ["high_blood_pressure", "injury"],
    "injury_areas": ["knee"],
    "cleared_points": ["high_blood_pressure"],
    "diet_type": "vegetarian",
    "allergies": ["milk", "other"],
    "meals_per_day": 4,
}


def _answers(profile: dict[str, Any]) -> dict[str, Any]:
    return {name: profile[name] for name in ANSWERS}


async def test_health_and_food_are_not_asked_until_answered_and_nothing_is_an_answer(
    client: httpx.AsyncClient,
) -> None:
    headers = await _with_profile(client)
    new = (await client.get(PROFILE, headers=headers)).json()
    assert _answers(new) == dict.fromkeys(ANSWERS)
    none = await _patch(client, headers, health_points=[], allergies=[])
    assert (none.json()["health_points"], none.json()["allergies"]) == ([], [])


async def test_health_and_food_stay_when_left_out_and_go_with_null(
    client: httpx.AsyncClient,
) -> None:
    headers = await _with_profile(client)
    assert _answers((await _patch(client, headers, **ANSWERS)).json()) == ANSWERS
    # An installed phone app replaces the profile without knowing the fields.
    assert _answers((await _put_profile(client, headers, weight_kg=77)).json()) == ANSWERS
    assert _answers((await _patch(client, headers, locale="mk")).json()) == ANSWERS
    cleared = await _patch(client, headers, **dict.fromkeys(ANSWERS))
    assert _answers(cleared.json()) == dict.fromkeys(ANSWERS)


async def test_a_point_that_comes_back_is_open_again(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)
    await _patch(client, headers, **ANSWERS)
    healed = (await _patch(client, headers, health_points=[])).json()
    assert (healed["injury_areas"], healed["cleared_points"]) == (None, None)
    again = (await _patch(client, headers, health_points=["high_blood_pressure"])).json()
    assert again["cleared_points"] is None


async def test_lists_are_stored_once_in_order_also_by_put(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    saved = await _put_profile(
        client,
        headers,
        health_points=["injury", "heart_condition", "injury"],
        cleared_points=["chest_pain"],
        allergies=["nuts", "gluten", "nuts"],
    )
    assert saved.json()["health_points"] == ["heart_condition", "injury"]
    assert saved.json()["cleared_points"] is None
    assert saved.json()["allergies"] == ["gluten", "nuts"]


@pytest.mark.parametrize(
    "fields",
    [
        {"health_points": ["sad"]},
        {"health_points": "injury"},
        {"injury_areas": ["my left knee"]},
        {"diet_type": "raw"},
        {"allergies": ["strawberries"]},
        {"meals_per_day": 0},
        {"meals_per_day": 9},
    ],
)
async def test_unknown_health_and_food_answers_are_refused(
    client: httpx.AsyncClient, fields: dict[str, Any]
) -> None:
    headers = await _with_profile(client)
    assert (await _patch(client, headers, **fields)).status_code == 422
    assert (await _put_profile(client, headers, **fields)).status_code == 422


async def test_no_goal_to_lose_weight_during_a_pregnancy(client: httpx.AsyncClient) -> None:
    headers = await _with_profile(client)
    loss = {"goal_type": "lose_weight", "title": "Lighter", "target_weight_kg": 70}
    goal = (await _create_goal(client, headers, **loss)).json()
    url = f"/api/v1/goals/{goal['id']}"
    await _patch(client, headers, health_points=["pregnancy_birth"])

    refused = await _create_goal(client, headers, **loss)
    assert (refused.status_code, refused.json()["reason"]) == (422, "no_weight_loss_now")
    lower = await client.patch(url, json={"target_weight_kg": 65}, headers=headers)
    assert lower.json()["reason"] == "no_weight_loss_now"
    assert (await _create_goal(client, headers)).status_code == 201
    ended = await client.patch(url, json={"status": "abandoned"}, headers=headers)
    assert ended.status_code == 200
    back = await client.patch(url, json={"status": "active"}, headers=headers)
    assert back.json()["reason"] == "no_weight_loss_now"
    targets = (await client.get("/api/v1/nutrition/targets/today", headers=headers)).json()
    assert targets["goal"] == "maintain"

    await _patch(client, headers, health_points=[])
    assert (await client.patch(url, json={"status": "active"}, headers=headers)).status_code == 200
