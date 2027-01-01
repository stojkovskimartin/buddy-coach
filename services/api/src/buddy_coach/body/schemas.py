"""Public request/response models of the body module."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

from buddy_coach.body.domain import MAX_IMPORT_BATCH, PHONE_SOURCES, WeightSource
from buddy_coach.profile.domain import MAX_WEIGHT_KG, MIN_WEIGHT_KG


class WeightIn(BaseModel):
    """A weight typed in by the athlete."""

    weight_kg: float = Field(ge=MIN_WEIGHT_KG, le=MAX_WEIGHT_KG)
    measured_at: AwareDatetime | None = Field(
        default=None, description="When it was measured, with its UTC offset; default now"
    )


class ImportedWeight(BaseModel):
    """A measurement from a phone health store, identified by that store's own id."""

    source: WeightSource
    external_id: str = Field(min_length=1, max_length=128)
    measured_at: AwareDatetime
    weight_kg: float = Field(
        gt=0,
        le=1000,
        description=f"Readings outside {MIN_WEIGHT_KG:g}-{MAX_WEIGHT_KG:g} kg are skipped",
    )

    @field_validator("source")
    @classmethod
    def _not_manual(cls, source: WeightSource) -> WeightSource:
        if source is WeightSource.MANUAL:
            raise ValueError("manual weights are logged with POST /body/weights")
        return source


class WeightImportIn(BaseModel):
    """A batch from one sync. Sending the same weights again updates them, never duplicates."""

    weights: list[ImportedWeight] = Field(min_length=1, max_length=MAX_IMPORT_BATCH)

    @field_validator("weights")
    @classmethod
    def _from_the_phone(cls, weights: list[ImportedWeight]) -> list[ImportedWeight]:
        if any(w.source not in PHONE_SOURCES for w in weights):
            raise ValueError("only Apple Health and Health Connect weights are imported here")
        return weights


class WeightImportResult(BaseModel):
    """New, updated and skipped (implausible) measurements."""

    created: int
    updated: int
    skipped: int


class WeightOut(BaseModel):
    """A stored measurement."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    source: WeightSource
    measured_at: datetime
    day: date
    weight_kg: float


class WeightSourceOut(BaseModel):
    """A source the athlete has weights from (a smart scale via the phone, or typed in)."""

    source: WeightSource
    weights: int
    last_at: datetime


class TrendPoint(BaseModel):
    """The smoothed weight of one day with a measurement."""

    day: date
    weight_kg: float


class WeightHistoryOut(BaseModel):
    """Measurements in a range (newest first) and the trend (oldest first)."""

    weights: list[WeightOut]
    trend: list[TrendPoint] = Field(
        description="Mean of the measured days in the 7 days up to each day; one value per day"
    )
    numbers_paused: bool = Field(
        default=False, description="True while the app does not show body-weight numbers"
    )
