"""Public request/response models of the meals module."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    model_validator,
)

from buddy_coach.meals.domain import MAX_COPIED, MAX_GRAMS, MIN_GRAMS, FoodSource, MealSlot


def _storable(name: str) -> str:
    """PostgreSQL text cannot hold a NUL character."""
    if "\x00" in name:
        raise ValueError("The name contains a character that cannot be stored.")
    return name


def _this_century(at: datetime) -> datetime:
    """The first and last years cannot be converted between time zones."""
    if not 2000 <= at.year < 2100:
        raise ValueError("The year is not plausible.")
    return at


FoodName = Annotated[str, Field(min_length=1, max_length=120), AfterValidator(_storable)]


class MealEntryIn(BaseModel):
    """A food and the nutrients of the portion eaten (computed by the app from per-100 g values)."""

    model_config = ConfigDict(str_strip_whitespace=True)

    id: uuid.UUID | None = Field(
        default=None,
        description="An id the client makes for this request. Sent again under the same id, the "
        "food is not added twice: the answer is the entry stored the first time",
    )
    meal: MealSlot
    name: FoodName
    grams: float = Field(ge=MIN_GRAMS, le=MAX_GRAMS)
    kcal: float = Field(ge=0, allow_inf_nan=False)
    protein_g: float = Field(ge=0, allow_inf_nan=False)
    carbs_g: float = Field(ge=0, allow_inf_nan=False)
    fat_g: float = Field(ge=0, allow_inf_nan=False)
    source: FoodSource = FoodSource.MANUAL
    barcode: str | None = Field(default=None, pattern=r"^\d{6,32}$")
    eaten_at: Annotated[AwareDatetime, AfterValidator(_this_century)] | None = Field(
        default=None, description="When it was eaten, with its UTC offset; default now"
    )
    day: date | None = Field(
        default=None,
        description="The day it was eaten, without a time (instead of `eaten_at`): today or up to "
        "365 days back in the profile's time zone",
    )

    @model_validator(mode="after")
    def _one_way_to_say_when(self) -> MealEntryIn:
        if self.day is not None and self.eaten_at is not None:
            raise ValueError("Send either day or eaten_at, not both.")
        return self


class MealCopyIn(BaseModel):
    """Foods of one meal in the diary to add to the same meal of another day."""

    id: uuid.UUID = Field(
        description="An id the client makes for this request. Sent again under the same id, "
        "nothing is added twice: the answer is what was stored the first time"
    )
    entries: list[uuid.UUID] = Field(
        min_length=1, max_length=MAX_COPIED, description="The entries to copy, as the user saw them"
    )
    day: date | None = Field(
        default=None,
        description="Where to: today (the default) or up to 365 days back in the profile's time "
        "zone",
    )
    only_if_empty: bool = Field(
        default=False, description="Refuse when that meal already has food on `day`"
    )


class MealEntryEdit(BaseModel):
    """Corrections to a diary entry; only the fields sent are changed. New grams change the
    nutrients in proportion, except those sent along."""

    model_config = ConfigDict(str_strip_whitespace=True)

    meal: MealSlot | None = None
    grams: float | None = Field(default=None, ge=MIN_GRAMS, le=MAX_GRAMS)
    name: FoodName | None = None
    kcal: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    protein_g: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    carbs_g: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    fat_g: float | None = Field(default=None, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def _something_and_no_null(self) -> MealEntryEdit:
        if not self.model_fields_set:
            raise ValueError("Send at least one field to change.")
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class MealEntryOut(BaseModel):
    """A stored diary entry."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    eaten_at: datetime
    day: date
    meal: MealSlot
    name: str
    grams: float
    kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float
    source: FoodSource
    barcode: str | None


class NutrientTotals(BaseModel):
    """Sums of a day (or of any set of entries)."""

    kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float


class DayTotals(BaseModel):
    """Sums of a day; null while the app shows food without its numbers."""

    kcal: float | None
    protein_g: float | None
    carbs_g: float | None
    fat_g: float | None


NO_TOTALS = DayTotals(kcal=None, protein_g=None, carbs_g=None, fat_g=None)


class MealDayOut(BaseModel):
    """One day of the diary: entries in the order eaten and their totals."""

    day: date
    entries: list[MealEntryOut]
    totals: DayTotals
    numbers_paused: bool = Field(
        default=False, description="True while the app shows food without its numbers"
    )


class DailyTotalsOut(NutrientTotals):
    """Totals of one day that has entries."""

    day: date
