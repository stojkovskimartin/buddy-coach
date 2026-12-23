"""Nutrition use cases."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, timedelta
from typing import Protocol

from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import NotFoundError
from buddy_coach.nutrition.domain import PLAN_WINDOW_DAYS, targets_for
from buddy_coach.nutrition.schemas import TargetReason, TargetsOut
from buddy_coach.profile.domain import AthleteSnapshot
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


class NutritionService:
    """Read-only for now: no transactions. Targets are computed on every read, so an edited or
    deleted workout counts at once."""

    def __init__(self, athletes: AthleteLookup, training: TrainingLog, now: Clock) -> None:
        self._athletes = athletes
        self._training = training
        self._now = now

    async def targets_today(self, user_id: uuid.UUID) -> TargetsOut:
        """Today's targets (the athlete's day); NotFoundError before onboarding."""
        athlete = await self._athletes.athlete_snapshot(user_id)
        if athlete is None:
            raise NotFoundError(ONBOARDING_NEEDED)
        today = local_date(self._now(), athlete.timezone)
        sessions = await self._training.sessions(
            user_id, today - timedelta(days=PLAN_WINDOW_DAYS - 1), today
        )
        result = targets_for(athlete, today, sessions)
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
            reasons=[
                TargetReason(code=r.code, kcal=r.kcal, minutes=r.minutes) for r in result.reasons
            ],
        )
