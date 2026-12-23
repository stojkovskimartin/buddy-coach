"""Public response models of the nutrition module."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel, Field

from buddy_coach.nutrition.domain import TrainingNote
from buddy_coach.science.nutrition import EnergyGoal, TargetNote


class TargetReason(BaseModel):
    """One reason behind the targets as a code with its numbers; the apps hold the wording."""

    code: TrainingNote | TargetNote
    kcal: int | None = Field(default=None, description="Training calories the targets include")
    minutes: int | None = Field(
        default=None, description="Planned minutes a day on average, or minutes logged today"
    )


class TargetsOut(BaseModel):
    """Today's energy and macro targets and why they are what they are."""

    day: date
    goal: EnergyGoal
    kcal: int
    protein_g: int
    carbs_g: int
    fat_g: int
    maintenance_kcal: int
    floor_applied: bool
    training_kcal_estimated: bool
    """True while training energy comes from the planned week, not from today's workouts."""
    reasons: list[TargetReason]
