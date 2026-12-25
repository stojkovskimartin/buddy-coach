"""Public request/response models of the profile module."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated
from zoneinfo import available_timezones

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from buddy_coach.profile.domain import (
    MAX_WEIGHT_KG,
    MIN_WEIGHT_KG,
    CoachStyle,
    DailyMovement,
    ExperienceLevel,
    GoalPriority,
    GoalStatus,
    GoalType,
    Sex,
    Sport,
)

_TIMEZONES = frozenset(available_timezones())


def _known_timezone(value: str) -> str:
    if value not in _TIMEZONES:
        msg = "Unknown timezone"
        raise ValueError(msg)
    return value


# The limits of the profile's fields, the same for creating and changing it.
BirthYear = Annotated[int, Field(ge=1920, le=2100)]
HeightCm = Annotated[float, Field(ge=100, le=250)]
WeightKg = Annotated[float, Field(ge=MIN_WEIGHT_KG, le=MAX_WEIGHT_KG)]
DaysPerWeek = Annotated[int, Field(ge=1, le=7)]
MinutesPerSession = Annotated[int, Field(ge=10, le=600)]
Timezone = Annotated[str, AfterValidator(_known_timezone)]
Locale = Annotated[str, Field(pattern=r"^[a-z]{2}(-[A-Z]{2})?$")]


class ProfileIn(BaseModel):
    """Create or replace the profile. ``daily_movement`` and ``setup_open`` keep what is stored
    when they are left out, because installed phone apps do not know them."""

    birth_year: BirthYear
    sex: Sex
    height_cm: HeightCm
    weight_kg: WeightKg
    experience: ExperienceLevel
    coach_style: CoachStyle = CoachStyle.FRIENDLY
    available_days_per_week: DaysPerWeek
    minutes_per_session: MinutesPerSession
    timezone: Timezone = "Europe/Zurich"
    locale: Locale = "en"
    daily_movement: DailyMovement | None = None
    """Movement outside training; null: not answered (the targets then assume little)."""
    setup_open: bool = False
    """True while the guided start is not finished."""


class ProfileUpdate(BaseModel):
    """Change fields of the profile; only the fields sent are changed. Null clears
    ``daily_movement`` (not answered) and is refused for every other field."""

    birth_year: BirthYear | None = None
    sex: Sex | None = None
    height_cm: HeightCm | None = None
    weight_kg: WeightKg | None = None
    experience: ExperienceLevel | None = None
    coach_style: CoachStyle | None = None
    available_days_per_week: DaysPerWeek | None = None
    minutes_per_session: MinutesPerSession | None = None
    timezone: Timezone | None = None
    locale: Locale | None = None
    daily_movement: DailyMovement | None = None
    setup_open: bool | None = None

    @model_validator(mode="after")
    def _something_and_no_null(self) -> ProfileUpdate:
        if not self.model_fields_set:
            raise ValueError("Send at least one field to change.")
        for name in sorted(self.model_fields_set - {"daily_movement"}):
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class ProfileOut(ProfileIn):
    """The stored profile."""

    model_config = ConfigDict(from_attributes=True)

    user_id: uuid.UUID
    updated_at: datetime


class ProfileRecord(ProfileOut):
    """The stored profile for the data export."""

    weight_source: str | None
    """Where the weight was measured (null: typed in)."""


class GoalIn(BaseModel):
    """Create a goal."""

    goal_type: GoalType
    title: str = Field(min_length=1, max_length=120)
    sport: Sport | None = None
    target_weight_kg: float | None = Field(default=None, ge=MIN_WEIGHT_KG, le=MAX_WEIGHT_KG)
    event_distance_km: float | None = Field(default=None, gt=0, le=10_000)
    target_date: date | None = None
    priority: GoalPriority = GoalPriority.PRIMARY


class GoalUpdate(BaseModel):
    """Change a goal's status, or correct an active goal's title, sport, targets and date. Only
    the fields sent are changed; the targets and the date can be cleared with null where the
    goal type allows it. The goal type and the priority stay."""

    status: GoalStatus | None = None
    title: str | None = Field(default=None, min_length=1, max_length=120)
    sport: Sport | None = None
    target_weight_kg: float | None = Field(default=None, ge=MIN_WEIGHT_KG, le=MAX_WEIGHT_KG)
    event_distance_km: float | None = Field(default=None, gt=0, le=10_000)
    target_date: date | None = None

    @model_validator(mode="after")
    def _something_and_no_null_status_or_title(self) -> GoalUpdate:
        if not self.model_fields_set:
            raise ValueError("Send at least one field to change.")
        for name in ("status", "title"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class GoalOut(BaseModel):
    """A stored goal."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    goal_type: GoalType
    title: str
    sport: Sport | None
    target_weight_kg: float | None
    event_distance_km: float | None
    target_date: date | None
    priority: GoalPriority
    status: GoalStatus
    created_at: datetime


class ProfileExport(BaseModel):
    """The user's profile (None before onboarding) and all goals, for the data export."""

    profile: ProfileRecord | None
    goals: list[GoalOut]
