"""HTTP endpoints for the food diary."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Query, Response, status

from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.meals.deps import MealServiceDep
from buddy_coach.meals.domain import MAX_COPIED
from buddy_coach.meals.schemas import (
    NO_TOTALS,
    DailyTotalsOut,
    MealCopyIn,
    MealDayOut,
    MealEntryEdit,
    MealEntryIn,
    MealEntryOut,
)
from buddy_coach.nutrition.deps import FoodNumbersPausedDep

router = APIRouter(prefix="/meals", tags=["meals"])

_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {"description": "Not yours or gone"}
}


@router.post("/entries", response_model=MealEntryOut, status_code=status.HTTP_201_CREATED)
async def log_meal(
    body: MealEntryIn, current: CurrentUserDep, service: MealServiceDep
) -> MealEntryOut:
    """Add a food and the nutrients of the portion eaten, today or up to 365 days back."""
    return MealEntryOut.model_validate(await service.log(current.id, body))


@router.get("/entries", response_model=MealDayOut)
async def meal_day(
    current: CurrentUserDep,
    service: MealServiceDep,
    paused: FoodNumbersPausedDep,
    day: Annotated[date | None, Query()] = None,
) -> MealDayOut:
    """One day of the diary (default: today in the athlete's time zone) with its totals."""
    shown = await service.day(current.id, day or await service.today(current.id))
    if not paused:
        return shown
    return shown.model_copy(update={"numbers_paused": True, "totals": NO_TOTALS})


@router.post(
    "/copies",
    response_model=list[MealEntryOut],
    status_code=status.HTTP_201_CREATED,
    responses=_NOT_FOUND,
)
async def copy_meal(
    body: MealCopyIn, current: CurrentUserDep, service: MealServiceDep
) -> list[MealEntryOut]:
    """Add foods of a meal to the same meal of another day, all or none, with the values stored
    for them. Answers the new entries."""
    return [MealEntryOut.model_validate(e) for e in await service.copy(current.id, body)]


@router.delete("/entries", status_code=status.HTTP_204_NO_CONTENT)
async def delete_meals(
    current: CurrentUserDep,
    service: MealServiceDep,
    ids: Annotated[list[uuid.UUID], Query(alias="id", min_length=1, max_length=MAX_COPIED)],
) -> Response:
    """Delete several diary entries together (undo a copied meal). Those already gone, or not
    yours, are passed over, so it can be sent again."""
    await service.delete_all(current.id, ids)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/entries/{entry_id}", response_model=MealEntryOut, responses=_NOT_FOUND)
async def edit_meal(
    entry_id: uuid.UUID, body: MealEntryEdit, current: CurrentUserDep, service: MealServiceDep
) -> MealEntryOut:
    """Correct a diary entry: its meal and grams (the nutrients follow the grams) and, for a
    typed-in food only, its name and nutrients."""
    return MealEntryOut.model_validate(await service.edit(current.id, entry_id, body))


@router.delete("/entries/{entry_id}", status_code=status.HTTP_204_NO_CONTENT, responses=_NOT_FOUND)
async def delete_meal(
    entry_id: uuid.UUID, current: CurrentUserDep, service: MealServiceDep
) -> Response:
    """Delete a diary entry."""
    await service.delete(current.id, entry_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/recent", response_model=list[MealEntryOut])
async def recent_foods(current: CurrentUserDep, service: MealServiceDep) -> list[MealEntryOut]:
    """The last different foods of the diary (at most 8), each as it was last added."""
    return await service.recent(current.id)


@router.get("/daily", response_model=list[DailyTotalsOut])
async def daily_totals(
    current: CurrentUserDep,
    service: MealServiceDep,
    paused: FoodNumbersPausedDep,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
) -> list[DailyTotalsOut]:
    """Calories and macros per day with entries (default: the last 28 days). Max 366 days.
    Empty while the app hides food numbers (`numbers_paused` of GET /meals/entries)."""
    end = end or await service.today(current.id)
    start = start or end - timedelta(days=27)
    totals = await service.daily_totals(current.id, start, end)
    return [] if paused else totals
