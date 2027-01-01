"""HTTP endpoints for the profile and goals."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, status

from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.nutrition.deps import FoodNumbersPausedDep
from buddy_coach.profile.deps import ProfileServiceDep
from buddy_coach.profile.domain import BODY_GOALS, WEIGHT_GOALS, GoalStatus
from buddy_coach.profile.models import Goal
from buddy_coach.profile.schemas import (
    GoalIn,
    GoalOut,
    GoalUpdate,
    ProfileIn,
    ProfileOut,
    ProfileUpdate,
)

router = APIRouter(tags=["profile"])


@router.get("/profile", response_model=ProfileOut)
async def get_profile(current: CurrentUserDep, service: ProfileServiceDep) -> ProfileOut:
    """Return the caller's profile."""
    return ProfileOut.model_validate(await service.get_profile(current.id))


@router.put("/profile", response_model=ProfileOut)
async def put_profile(
    body: ProfileIn, current: CurrentUserDep, service: ProfileServiceDep
) -> ProfileOut:
    """Create or replace the caller's profile."""
    return ProfileOut.model_validate(await service.upsert_profile(current.id, body))


@router.patch(
    "/profile",
    response_model=ProfileOut,
    responses={status.HTTP_404_NOT_FOUND: {"description": "No profile yet"}},
)
async def patch_profile(
    body: ProfileUpdate, current: CurrentUserDep, service: ProfileServiceDep
) -> ProfileOut:
    """Change only the fields sent; everything else stays as it is stored."""
    return ProfileOut.model_validate(await service.update_profile(current.id, body))


def _goal(goal: Goal, paused: bool) -> GoalOut:
    """The goal; while the app hides food numbers without a target weight, and a weight goal
    without its date too. Goals about the body are marked, for their titles. Only the answer
    differs: what is stored stays."""
    shown = GoalOut.model_validate(goal)
    if not paused:
        return shown
    hidden: dict[str, Any] = {
        "target_weight_kg": None,
        "numbers_paused": goal.goal_type in BODY_GOALS,
    }
    if goal.goal_type in WEIGHT_GOALS:
        hidden["target_date"] = None
    return shown.model_copy(update=hidden)


@router.get("/goals", response_model=list[GoalOut], tags=["goals"])
async def list_goals(
    current: CurrentUserDep,
    service: ProfileServiceDep,
    paused: FoodNumbersPausedDep,
    status: GoalStatus | None = None,
) -> list[GoalOut]:
    """List the caller's goals, newest first. Target weights, and the dates of weight goals, are
    null while the app hides food numbers."""
    goals = await service.list_goals(current.id, status)
    return [_goal(goal, paused) for goal in goals]


@router.post("/goals", response_model=GoalOut, status_code=status.HTTP_201_CREATED, tags=["goals"])
async def create_goal(
    body: GoalIn, current: CurrentUserDep, service: ProfileServiceDep, paused: FoodNumbersPausedDep
) -> GoalOut:
    """Create a goal."""
    return _goal(await service.create_goal(current.id, body), paused)


@router.patch(
    "/goals/{goal_id}",
    response_model=GoalOut,
    tags=["goals"],
    responses={
        status.HTTP_404_NOT_FOUND: {"description": "Not yours or gone"},
        status.HTTP_409_CONFLICT: {"description": "Fields of a goal that is not active"},
    },
)
async def update_goal(
    goal_id: uuid.UUID,
    body: GoalUpdate,
    current: CurrentUserDep,
    service: ProfileServiceDep,
    paused: FoodNumbersPausedDep,
) -> GoalOut:
    """Change a goal's status, or correct an active goal's title, sport, targets and date (only
    the fields sent). Fields of an achieved or abandoned goal are refused (409
    `goal_not_active`)."""
    return _goal(await service.update_goal(current.id, goal_id, body), paused)
