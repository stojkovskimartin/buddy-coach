"""HTTP endpoints for training plans."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, status

from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.planning.deps import PlanningServiceDep
from buddy_coach.planning.schemas import PlannedWeekOut

router = APIRouter(prefix="/planning", tags=["planning"])

_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {"description": "No profile yet (complete onboarding first)"}
}


@router.get("/week", response_model=PlannedWeekOut, responses=_NOT_FOUND)
async def current_week(current: CurrentUserDep, service: PlanningServiceDep) -> PlannedWeekOut:
    """This week's periodised training plan adapted to check-in readiness, pain and missed days."""
    return await service.current_week(current.id)
