"""Dependencies for the planning module."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.checkin.deps import CheckinServiceDep
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import Clock, get_clock, get_event_bus
from buddy_coach.core.events import EventBus
from buddy_coach.planning.service import PlanningService
from buddy_coach.profile.service import ProfileService
from buddy_coach.workouts.deps import WorkoutServiceDep


def get_planning_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    events: Annotated[EventBus, Depends(get_event_bus)],
    clock: Annotated[Clock, Depends(get_clock)],
    checkins: CheckinServiceDep,
    workouts: WorkoutServiceDep,
) -> PlanningService:
    """Build the read-only planning service for one request."""
    return PlanningService(ProfileService(session, events), checkins, workouts, now=clock)


PlanningServiceDep = Annotated[PlanningService, Depends(get_planning_service)]
