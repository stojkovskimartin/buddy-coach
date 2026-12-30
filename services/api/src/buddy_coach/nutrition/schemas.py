"""Public response models of the nutrition module."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel

from buddy_coach.nutrition.domain import TargetReason
from buddy_coach.science.micronutrients import Nutrient
from buddy_coach.science.nutrition import EnergyGoal, Sex

UpperLimitScope = Literal["all_sources", "supplements_only"]


class MicronutrientReferenceOut(BaseModel):
    """D-A-CH adult (19-65) daily reference and EFSA upper limit as codes for client i18n."""

    nutrient: Nutrient
    daily_reference: float
    unit: str
    upper_limit: float | None
    upper_limit_scope: UpperLimitScope | None


class MicronutrientsOut(BaseModel):
    """Daily micronutrient reference values for the athlete's sex (not measured intake)."""

    sex: Sex
    items: list[MicronutrientReferenceOut]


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
