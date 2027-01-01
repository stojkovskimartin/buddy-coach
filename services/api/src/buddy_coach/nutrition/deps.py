"""Dependencies for the nutrition module."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.body.deps import BodyServiceDep
from buddy_coach.coach.service import ConversationService
from buddy_coach.core.config import Settings
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import Clock, get_app_settings, get_clock, get_event_bus
from buddy_coach.core.events import EventBus
from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.meals.deps import MealServiceDep
from buddy_coach.nutrition.service import NumbersPause, NutritionService
from buddy_coach.profile.service import ProfileService
from buddy_coach.workouts.deps import WorkoutServiceDep


def get_numbers_pause(
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    clock: Annotated[Clock, Depends(get_clock)],
) -> NumbersPause:
    """Whether food and body-weight numbers are hidden (the coach module decides, ADR-0021)."""
    return ConversationService(session, settings, now=clock)


async def get_food_numbers_paused(
    current: CurrentUserDep, pause: Annotated[NumbersPause, Depends(get_numbers_pause)]
) -> bool:
    """The same for the caller, for the endpoints of other modules that answer such numbers."""
    return await pause.food_numbers_paused(current.id)


FoodNumbersPausedDep = Annotated[bool, Depends(get_food_numbers_paused)]


def get_nutrition_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    events: Annotated[EventBus, Depends(get_event_bus)],
    clock: Annotated[Clock, Depends(get_clock)],
    workouts: WorkoutServiceDep,
    meals: MealServiceDep,
    body: BodyServiceDep,
    pause: Annotated[NumbersPause, Depends(get_numbers_pause)],
) -> NutritionService:
    """Build the nutrition service for one request."""
    return NutritionService(
        ProfileService(session, events),
        workouts,
        now=clock,
        pause=pause,
        intakes=meals,
        weights=body,
    )


NutritionServiceDep = Annotated[NutritionService, Depends(get_nutrition_service)]
