from __future__ import annotations

from datetime import date, timedelta

import pytest

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.meals.domain import (
    MAX_DAYS_BACK,
    MAX_RANGE_DAYS,
    check_copy_target,
    check_day,
    check_plausible,
    scale,
    validate_range,
)

TODAY = date(2026, 11, 19)


def test_a_real_label_passes_with_rounding() -> None:
    check_plausible(grams=100, kcal=930, protein_g=0, carbs_g=0, fat_g=100)  # oil, rounded up
    check_plausible(grams=30, kcal=120, protein_g=3.1, carbs_g=20.4, fat_g=2.6)


def test_kilojoules_sent_as_kilocalories_are_refused() -> None:
    with pytest.raises(ValidationFailedError, match="kJ"):
        check_plausible(grams=100, kcal=1600, protein_g=10, carbs_g=60, fat_g=10)


def test_more_macronutrients_than_weight_are_refused() -> None:
    with pytest.raises(ValidationFailedError, match="more than the portion weighs"):
        check_plausible(grams=50, kcal=200, protein_g=30, carbs_g=30, fat_g=0)


def test_history_range_is_bounded() -> None:
    validate_range(TODAY - timedelta(days=MAX_RANGE_DAYS - 1), TODAY)
    with pytest.raises(ValidationFailedError):
        validate_range(TODAY, TODAY - timedelta(days=1))
    with pytest.raises(ValidationFailedError):
        validate_range(TODAY - timedelta(days=MAX_RANGE_DAYS), TODAY)


def test_nutrients_follow_the_grams() -> None:
    assert scale(300, 80, 120) == 450
    assert scale(scale(300, 80, 1), 1, 80) == pytest.approx(300, abs=0.01)


def test_food_is_added_today_or_up_to_a_year_back() -> None:
    check_day(TODAY, TODAY)
    check_day(TODAY - timedelta(days=MAX_DAYS_BACK), TODAY)
    with pytest.raises(ValidationFailedError, match="future"):
        check_day(TODAY + timedelta(days=1), TODAY)
    with pytest.raises(ValidationFailedError, match="days back"):
        check_day(TODAY - timedelta(days=MAX_DAYS_BACK + 1), TODAY)


@pytest.mark.parametrize(
    ("present", "only_if_empty"),
    [([], True), ([], False), (["coffee"], False), (["coffee", "oats"], False)],
)
def test_a_meal_is_copied_where_it_is_not_yet(present: list[str], only_if_empty: bool) -> None:
    check_copy_target(["oats", "oats", "milk"], present, only_if_empty=only_if_empty)


@pytest.mark.parametrize(
    ("present", "only_if_empty", "reason"),
    [
        (["coffee"], True, "meal_not_empty"),
        (["oats", "oats"], False, "foods_already_there"),
        (["coffee", "oats", "oats"], False, "foods_already_there"),
    ],
)
def test_a_meal_is_not_copied_where_it_already_is(
    present: list[str], only_if_empty: bool, reason: str
) -> None:
    with pytest.raises(ValidationFailedError) as refused:
        check_copy_target(["oats", "oats"], present, only_if_empty=only_if_empty)
    assert refused.value.reason == reason
