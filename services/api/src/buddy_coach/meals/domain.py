"""Rules for food-diary entries, free of frameworks."""

from __future__ import annotations

from collections import Counter
from collections.abc import Hashable, Iterable
from datetime import date, timedelta
from enum import StrEnum

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.science.nutrition import KCAL_PER_G_FAT

MAX_RANGE_DAYS = 366
MIN_GRAMS = 0.1
MAX_GRAMS = 5000.0
MAX_KCAL = 10_000.0
MAX_DAYS_BACK = 365
"""How far back food can be added: a typing mistake in the year is refused."""
MAX_COPIED = 50
"""Foods copied or removed with one request."""
ROUNDING_TOLERANCE = 1.05
"""Labels round their values; a few percent over the physical limit is still plausible."""


class MealSlot(StrEnum):
    """When in the day the food was eaten."""

    BREAKFAST = "breakfast"
    LUNCH = "lunch"
    DINNER = "dinner"
    SNACK = "snack"


class FoodSource(StrEnum):
    """Where the nutrient values came from."""

    MANUAL = "manual"
    OPEN_FOOD_FACTS = "open_food_facts"
    FOOD_TABLE = "food_table"
    """The apps' built-in table of common foods (ADR-0022): an estimate."""


def check_plausible(
    grams: float, kcal: float, protein_g: float, carbs_g: float, fat_g: float
) -> None:
    """A portion cannot hold more macronutrients than its weight, nor more energy than pure fat
    or than ``MAX_KCAL``. Catches unit mix-ups such as kilojoules sent as kilocalories."""
    if protein_g + carbs_g + fat_g > grams * ROUNDING_TOLERANCE:
        raise ValidationFailedError(
            "Protein, carbs and fat add up to more than the portion weighs.",
            reason="macros_over_portion",
        )
    if kcal > grams * KCAL_PER_G_FAT * ROUNDING_TOLERANCE:
        raise ValidationFailedError(
            "That is more energy than the portion can hold. kJ instead of kcal?",
            reason="energy_over_portion",
        )
    if kcal > MAX_KCAL:
        raise ValidationFailedError(
            f"At most {MAX_KCAL:.0f} kcal per entry.", reason="energy_over_limit"
        )


def scale(value: float, old_grams: float, new_grams: float) -> float:
    """A nutrient of a portion after its weight changed. Four decimals are kept, so changing the
    grams back gives the same value again."""
    return round(value * new_grams / old_grams, 4)


def check_day(day: date, today: date) -> None:
    """Food is added to today or an earlier day, at most ``MAX_DAYS_BACK`` days ago."""
    if day > today:
        raise ValidationFailedError(
            "A meal cannot be eaten in the future.", reason="food_in_future"
        )
    if day < today - timedelta(days=MAX_DAYS_BACK):
        raise ValidationFailedError(
            f"Food can be added up to {MAX_DAYS_BACK} days back, not on {day}.",
            reason="food_too_old",
        )


def check_copy_target(
    copied: Iterable[Hashable], present: Iterable[Hashable], *, only_if_empty: bool
) -> None:
    """A meal is not copied to where all of its foods already are (a second tab, another phone),
    nor, when only an empty meal was meant, to one that has food by now."""
    there = Counter(present)
    if only_if_empty and there:
        raise ValidationFailedError(
            "There is already food in this meal. Nothing was added.", reason="meal_not_empty"
        )
    if not Counter(copied) - there:
        raise ValidationFailedError(
            "These foods are already in this meal on that day. Nothing was added.",
            reason="foods_already_there",
        )


def validate_range(start: date, end: date) -> None:
    """History queries are bounded."""
    if end < start:
        raise ValidationFailedError(f"The range ends ({end}) before it starts ({start}).")
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise ValidationFailedError(f"At most {MAX_RANGE_DAYS} days per request.")
