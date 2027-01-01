"""Nutrition use cases."""

from __future__ import annotations

import uuid
from collections.abc import Collection, Sequence
from datetime import date, timedelta
from typing import Protocol

from buddy_coach.body.domain import WeightSource
from buddy_coach.body.schemas import WeightHistoryOut
from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import NotFoundError
from buddy_coach.meals.schemas import DailyTotalsOut
from buddy_coach.nutrition.domain import ADAPTIVE_WINDOW_DAYS, targets_for
from buddy_coach.nutrition.schemas import (
    MicronutrientReferenceOut,
    MicronutrientsOut,
    TargetsOut,
    UpperLimitScope,
)
from buddy_coach.profile.domain import AthleteSnapshot
from buddy_coach.science.micronutrients import (
    SUPPLEMENT_ONLY_LIMITS,
    UNITS,
    UPPER_LIMIT,
    Nutrient,
    reference_for,
)
from buddy_coach.science.nutrition import DailyIntake, Sex, WeightEntry
from buddy_coach.workouts.domain import TrainingSession

ONBOARDING_NEEDED = "Complete your profile first, so the coach can calculate your targets."


class AthleteLookup(Protocol):
    """What the nutrition module needs from the profile module."""

    async def athlete_snapshot(self, user_id: uuid.UUID) -> AthleteSnapshot | None: ...


class TrainingLog(Protocol):
    """What the nutrition module needs from the workouts module."""

    async def sessions(
        self, user_id: uuid.UUID, start: date, end: date
    ) -> Sequence[TrainingSession]: ...


class IntakeLog(Protocol):
    """What the nutrition module needs from the meals module."""

    async def daily_totals(
        self, user_id: uuid.UUID, start: date, end: date
    ) -> list[DailyTotalsOut]: ...


class WeightLog(Protocol):
    """What the nutrition module needs from the body module."""

    async def history(
        self,
        user_id: uuid.UUID,
        start: date,
        end: date,
        without: Collection[WeightSource] = (),
    ) -> WeightHistoryOut: ...


class NumbersPause(Protocol):
    """What the nutrition module needs from the coach module."""

    async def food_numbers_paused(self, user_id: uuid.UUID) -> bool: ...


class TargetsPausedError(NotFoundError):
    """There are no targets for now. A 404 like the one before onboarding, because apps without
    this rule then take the targets off the screen; they would keep them after another error."""

    code = "targets_paused"
    title = "Targets paused"


class NutritionService:
    """Read-only for now: no transactions. Targets are computed on every read, so an edited or
    deleted workout counts at once."""

    def __init__(
        self,
        athletes: AthleteLookup,
        training: TrainingLog,
        now: Clock,
        pause: NumbersPause,
        intakes: IntakeLog | None = None,
        weights: WeightLog | None = None,
    ) -> None:
        self._athletes = athletes
        self._training = training
        self._now = now
        self._pause = pause
        self._intakes = intakes
        self._weights = weights

    async def targets_today(
        self, user_id: uuid.UUID, without: Collection[WeightSource] = ()
    ) -> TargetsOut:
        """Today's targets (the athlete's day); NotFoundError before onboarding,
        TargetsPausedError while the app hides food numbers (ADR-0021). ``without``
        excludes weight sources from adaptive maintenance (e.g. Withings for AI coach calls)."""
        if await self._pause.food_numbers_paused(user_id):
            raise TargetsPausedError("There are no targets for now.")
        athlete = await self._athletes.athlete_snapshot(user_id)
        if athlete is None:
            raise NotFoundError(ONBOARDING_NEEDED)
        today = local_date(self._now(), athlete.timezone)
        sessions = await self._training.sessions(
            user_id, today - timedelta(days=ADAPTIVE_WINDOW_DAYS), today
        )
        intakes: list[DailyIntake] = []
        weights: list[WeightEntry] = []
        if self._intakes is not None and self._weights is not None:
            # Exact same completed-day window for both, so incomplete today never lowers coverage.
            start = today - timedelta(days=ADAPTIVE_WINDOW_DAYS)
            end = today - timedelta(days=1)
            totals = await self._intakes.daily_totals(user_id, start, end)
            intakes = [DailyIntake(day=d.day, kcal=d.kcal) for d in totals if d.kcal > 0]
            weight_hist = await self._weights.history(user_id, start, end, without=without)
            morning: dict[date, float] = {}
            for row in sorted(weight_hist.weights, key=lambda r: r.measured_at):
                morning.setdefault(row.day, row.weight_kg)
            weights = [WeightEntry(day=d, weight_kg=kg) for d, kg in morning.items()]
        result = targets_for(athlete, today, sessions, intakes=intakes, weights=weights)
        targets = result.targets
        return TargetsOut(
            day=today,
            goal=result.goal,
            kcal=targets.kcal,
            protein_g=targets.protein_g,
            carbs_g=targets.carbs_g,
            fat_g=targets.fat_g,
            maintenance_kcal=targets.maintenance_kcal,
            floor_applied=targets.floor_applied,
            training_kcal_estimated=result.training_estimated,
            reasons=list(result.reasons),
        )

    async def micronutrients(self, user_id: uuid.UUID) -> MicronutrientsOut:
        """Adult (19-65) D-A-CH reference intakes and EFSA upper limits for the athlete's sex."""
        athlete = await self._athletes.athlete_snapshot(user_id)
        if athlete is None:
            raise NotFoundError(ONBOARDING_NEEDED)
        sex = Sex(athlete.sex.value)
        items: list[MicronutrientReferenceOut] = []
        for nutrient in Nutrient:
            ul = UPPER_LIMIT.get(nutrient)
            scope: UpperLimitScope | None = None
            if ul is not None:
                scope = "supplements_only" if nutrient in SUPPLEMENT_ONLY_LIMITS else "all_sources"
            items.append(
                MicronutrientReferenceOut(
                    nutrient=nutrient,
                    daily_reference=reference_for(nutrient, sex),
                    unit=UNITS[nutrient],
                    upper_limit=ul,
                    upper_limit_scope=scope,
                )
            )
        return MicronutrientsOut(sex=sex, items=items)
