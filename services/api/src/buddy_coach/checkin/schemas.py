"""Public request/response models of the check-in module."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel, ConfigDict, Field

from buddy_coach.checkin.domain import HeartValue, ValueSource
from buddy_coach.recovery.domain import HrvMethod, RecoverySource
from buddy_coach.science.training import ReadinessLevel


class CheckinIn(BaseModel):
    """The morning check-in. Self-reports use 1 (bad) to 5 (great); device values are optional."""

    sleep_quality: int = Field(ge=1, le=5, description="1 = very poor, 5 = excellent")
    soreness: int = Field(ge=1, le=5, description="1 = very sore, 5 = not sore at all")
    mood: int = Field(ge=1, le=5, description="1 = very low, 5 = great")
    sleep_hours: float | None = Field(default=None, ge=0, le=16)
    hrv_ms: float | None = Field(
        default=None,
        gt=0,
        le=300,
        description="Overnight HRV: RMSSD, or as the device value it was taken from. Left out: "
        "the stored value stays; null clears it",
    )
    resting_hr: float | None = Field(
        default=None,
        ge=25,
        le=150,
        description="Beats per minute. Left out: the stored value stays; null clears it",
    )
    pain: bool = Field(default=False, description="Pain (not normal muscle soreness) today")
    sleep_hours_source: ValueSource | None = Field(
        default=None,
        description="The device this value was shown with, for each value taken over unchanged; "
        "null: typed in. Left out (older apps): in doubt it counts as from a device",
    )
    hrv_source: ValueSource | None = None
    resting_hr_source: ValueSource | None = None


class ReadinessOut(BaseModel):
    """Today's readiness: 0-100, a traffic light and what pulled it down."""

    score: int
    level: ReadinessLevel
    limiting_factors: list[str]


class CheckinOut(CheckinIn):
    """A saved check-in with the readiness for that day.

    Readiness is computed when read, not stored: a late check-in for an earlier day can change
    the baselines, and so the readiness, of the days after it.
    """

    model_config = ConfigDict(from_attributes=True)

    day: date
    hrv_method: HrvMethod | None = None
    """How the HRV value was computed; the two methods are never compared."""
    readiness: ReadinessOut
    new_baseline: bool = False
    """Whether ``new_baseline_values`` names any (for installed phone apps)."""
    new_baseline_values: list[HeartValue] = []
    """The heart values that come from another source for the first time: they count towards
    readiness again after a few check-ins."""


class CheckinRecord(CheckinIn):
    """A stored check-in as saved, without readiness (for the data export)."""

    model_config = ConfigDict(from_attributes=True)

    day: date
    hrv_method: HrvMethod | None = None


class DeviceReadingOut(BaseModel):
    """A value measured by a device, rounded as the form shows it."""

    model_config = ConfigDict(from_attributes=True)

    value: float
    source: RecoverySource


class DeviceValuesOut(BaseModel):
    """What the athlete's devices say about a day, to prefill the check-in; null where there is
    nothing, which is normal. Nothing is saved until the athlete saves the check-in."""

    model_config = ConfigDict(from_attributes=True)

    day: date
    sleep_hours: DeviceReadingOut | None
    hrv_ms: DeviceReadingOut | None
    resting_hr: DeviceReadingOut | None
