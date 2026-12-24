"""Public request/response models of the recovery module."""

from __future__ import annotations

from datetime import date

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from buddy_coach.recovery.domain import (
    HRV_METHOD,
    MAX_IMPORT_BATCH,
    PHONE_SOURCES,
    HrvMethod,
    Night,
    RecoverySource,
)


class NightIn(BaseModel):
    """A night read from the phone's health store, or a measurement without one (no
    ``sleep_min``). Implausible values are left out by the server."""

    ended_at: AwareDatetime = Field(description="When the athlete woke up, or of the measurement")
    started_at: AwareDatetime | None = Field(default=None, description="When the night began")
    sleep_min: float | None = Field(default=None, gt=0, le=2880, description="Minutes asleep")
    hrv_ms: float | None = Field(default=None, gt=0, le=1000)
    hrv_method: HrvMethod | None = Field(
        default=None, description="Needed with hrv_ms: sdnn (Apple Health), rmssd (Health Connect)"
    )
    resting_hr: float | None = Field(default=None, gt=0, le=300, description="Beats per minute")

    def to_night(self) -> Night:
        """The domain's value."""
        return Night(
            ended_at=self.ended_at,
            started_at=self.started_at,
            sleep_min=self.sleep_min,
            hrv_ms=self.hrv_ms,
            resting_hr=self.resting_hr,
        )


class RecoveryImportIn(BaseModel):
    """Nights from one phone health store. Send every part of a day together: a value sent for
    a day replaces the stored one, a value left out keeps it."""

    source: RecoverySource
    nights: list[NightIn] = Field(min_length=1, max_length=MAX_IMPORT_BATCH)

    @model_validator(mode="after")
    def _from_the_phone_with_its_method(self) -> RecoveryImportIn:
        if self.source not in PHONE_SOURCES:
            raise ValueError("only Apple Health and Health Connect nights are imported here")
        for night in self.nights:
            expected = HRV_METHOD[self.source] if night.hrv_ms is not None else None
            if night.hrv_method is not expected:
                raise ValueError(
                    f"hrv_method goes with hrv_ms and is {HRV_METHOD[self.source].value} "
                    f"for {self.source.value}"
                )
        return self


class RecoveryImportResult(BaseModel):
    """Days added or changed, and records left out (implausible, in the future or too old)."""

    created: int
    updated: int
    skipped: int


class RecoveryDayOut(BaseModel):
    """The stored values of one source for one day (for the data export)."""

    model_config = ConfigDict(from_attributes=True)

    day: date
    source: RecoverySource
    sleep_min: int | None
    hrv_ms: float | None
    hrv_method: HrvMethod | None
    resting_hr: float | None
