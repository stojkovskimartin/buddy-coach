from __future__ import annotations

from dataclasses import replace
from datetime import date, timedelta

import pytest

from buddy_coach.checkin.domain import (
    BASELINE_DAYS,
    MAX_LATE_DAYS,
    MAX_RANGE_DAYS,
    CheckinValues,
    HeartValue,
    ValueSource,
    new_baselines,
    readiness_for,
    resting_hr_baseline_on,
    validate_day,
    validate_range,
    with_sources,
)
from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.recovery.domain import DeviceDay, HrvMethod, Reading, RecoverySource
from buddy_coach.science.training import ReadinessLevel

TODAY = date(2026, 11, 18)
GOOD = CheckinValues(sleep_quality=5, soreness=5, mood=5)


@pytest.mark.parametrize("days_back", [0, 1, MAX_LATE_DAYS])
def test_today_and_recent_days_are_allowed(days_back: int) -> None:
    validate_day(TODAY - timedelta(days=days_back), TODAY)


@pytest.mark.parametrize(
    ("day", "message"),
    [(TODAY + timedelta(days=1), "future"), (TODAY - timedelta(days=MAX_LATE_DAYS + 1), "late")],
)
def test_future_and_too_old_days_are_refused(day: date, message: str) -> None:
    with pytest.raises(ValidationFailedError, match=message):
        validate_day(day, TODAY)


def test_range_must_be_ordered_and_bounded() -> None:
    validate_range(TODAY - timedelta(days=MAX_RANGE_DAYS - 1), TODAY)
    with pytest.raises(ValidationFailedError, match="before"):
        validate_range(TODAY, TODAY - timedelta(days=1))
    with pytest.raises(ValidationFailedError, match="At most"):
        validate_range(TODAY - timedelta(days=MAX_RANGE_DAYS), TODAY)


def _days(values: list[CheckinValues], start: int = 1) -> list[tuple[date, CheckinValues]]:
    """Pair values with the days before TODAY: start, start+1, ... days back."""
    return [(TODAY - timedelta(days=start + n), v) for n, v in enumerate(values)]


def test_good_morning_is_green() -> None:
    result = readiness_for(TODAY, GOOD, [])
    assert result.level is ReadinessLevel.GREEN
    assert result.score == 100


def test_pain_always_means_red() -> None:
    pain = CheckinValues(sleep_quality=5, soreness=5, mood=5, pain=True)
    assert readiness_for(TODAY, pain, []).level is ReadinessLevel.RED


def test_resting_hr_needs_three_earlier_values() -> None:
    high_rhr = CheckinValues(sleep_quality=5, soreness=5, mood=5, resting_hr=70)
    normal = CheckinValues(5, 5, 5, resting_hr=50)
    assert readiness_for(TODAY, high_rhr, _days([normal] * 2)).score == 100
    assert "resting_hr" in readiness_for(TODAY, high_rhr, _days([normal] * 3)).limiting_factors


def test_hrv_needs_seven_earlier_values() -> None:
    low_hrv = CheckinValues(sleep_quality=5, soreness=5, mood=5, hrv_ms=35)
    assert (
        readiness_for(TODAY, low_hrv, _days([CheckinValues(5, 5, 5, hrv_ms=70)] * 6)).score == 100
    )
    seven = [CheckinValues(5, 5, 5, hrv_ms=v) for v in (68, 70, 72, 69, 71, 70, 73)]
    assert "hrv" in readiness_for(TODAY, low_hrv, _days(seven)).limiting_factors


def test_only_the_seven_most_recent_values_form_the_baseline() -> None:
    today = CheckinValues(sleep_quality=5, soreness=5, mood=5, resting_hr=50)
    recent = _days([CheckinValues(5, 5, 5, resting_hr=50)] * 7)
    older_low = _days([CheckinValues(5, 5, 5, resting_hr=40)] * 5, start=8)
    assert (
        readiness_for(TODAY, today, older_low + recent).score
        == readiness_for(TODAY, today, recent).score
    )


@pytest.mark.parametrize(
    ("days_back", "counts"), [(BASELINE_DAYS, True), (BASELINE_DAYS + 1, False)]
)
def test_baseline_window_is_fourteen_days(days_back: int, counts: bool) -> None:
    high_rhr = CheckinValues(sleep_quality=5, soreness=5, mood=5, resting_hr=70)
    normal = CheckinValues(5, 5, 5, resting_hr=50)
    previous = [*_days([normal] * 2), (TODAY - timedelta(days=days_back), normal)]
    limited = "resting_hr" in readiness_for(TODAY, high_rhr, previous).limiting_factors
    assert limited is counts


def test_the_day_itself_and_later_days_are_not_part_of_the_baseline() -> None:
    high_rhr = CheckinValues(sleep_quality=5, soreness=5, mood=5, resting_hr=70)
    normal = CheckinValues(5, 5, 5, resting_hr=50)
    later = [(TODAY + timedelta(days=n), normal) for n in range(1, 4)]
    assert readiness_for(TODAY, high_rhr, [(TODAY, normal), *later]).score == 100


WHOOP, APPLE = RecoverySource.WHOOP, RecoverySource.APPLE_HEALTH
RMSSD, SDNN = HrvMethod.RMSSD, HrvMethod.SDNN


def _named(source: RecoverySource | None) -> ValueSource | None:
    return ValueSource(source.value) if source else None


@pytest.mark.parametrize(
    ("source", "method", "counts"),
    [
        (WHOOP, RMSSD, True),
        (APPLE, SDNN, False),  # another method: never one baseline
        (RecoverySource.POLAR, RMSSD, False),  # the same method on another device
        (None, RMSSD, False),  # typed in
    ],
)
def test_hrv_is_compared_only_with_the_same_source_and_method(
    source: RecoverySource | None, method: HrvMethod, counts: bool
) -> None:
    low = CheckinValues(5, 5, 5, hrv_ms=35, hrv_source=ValueSource.WHOOP, hrv_method=RMSSD)
    week = [
        CheckinValues(5, 5, 5, hrv_ms=v, hrv_source=_named(source), hrv_method=method)
        for v in (68, 70, 72, 69, 71, 70, 73)
    ]
    assert ("hrv" in readiness_for(TODAY, low, _days(week)).limiting_factors) is counts


def test_typed_values_of_two_methods_are_not_compared() -> None:
    low = CheckinValues(5, 5, 5, hrv_ms=35, hrv_method=SDNN)
    week = [CheckinValues(5, 5, 5, hrv_ms=v, hrv_method=RMSSD) for v in range(68, 75)]
    assert readiness_for(TODAY, low, _days(week)).score == 100


@pytest.mark.parametrize(("source", "counts"), [(WHOOP, True), (APPLE, False), (None, False)])
def test_resting_hr_is_compared_only_with_the_same_source(
    source: RecoverySource | None, counts: bool
) -> None:
    high = CheckinValues(5, 5, 5, resting_hr=70, resting_hr_source=ValueSource.WHOOP)
    earlier = _days(
        [
            CheckinValues(
                5, 5, 5, resting_hr=50, resting_hr_source=ValueSource(source) if source else None
            )
        ]
        * 3
    )
    assert ("resting_hr" in readiness_for(TODAY, high, earlier).limiting_factors) is counts


DEVICE = DeviceDay(Reading(7.3, WHOOP), Reading(48, APPLE), Reading(52, WHOOP))
ALL = {
    "sleep_hours",
    "hrv_ms",
    "resting_hr",
    "sleep_hours_source",
    "hrv_source",
    "resting_hr_source",
}
KNOWN = {WHOOP, APPLE}


def test_every_device_source_can_be_named_in_a_check_in() -> None:
    assert {s.value for s in ValueSource} == {s.value for s in RecoverySource} | {"device"}


def test_a_value_taken_over_names_its_device() -> None:
    values = CheckinValues(3, 3, 3, sleep_hours=7.3, hrv_ms=48, resting_hr=52)
    saved = with_sources(values, ALL, None, DEVICE, KNOWN)
    assert (saved.sleep_hours_source, saved.resting_hr_source) == (WHOOP, WHOOP)
    assert (saved.hrv_source, saved.hrv_method) == (APPLE, SDNN)


def test_the_athletes_own_value_wins_and_is_theirs() -> None:
    values = CheckinValues(3, 3, 3, sleep_hours=6, hrv_ms=50)
    saved = with_sources(values, ALL, None, DEVICE, KNOWN)
    assert (saved.sleep_hours, saved.sleep_hours_source) == (6, None)
    # A correction of an Apple value stays on Apple's scale.
    assert (saved.hrv_ms, saved.hrv_source, saved.hrv_method) == (50, None, SDNN)
    assert (saved.resting_hr, saved.resting_hr_source) == (None, None)  # cleared, not refilled


@pytest.mark.parametrize(
    ("shown", "stored_as"),
    [
        (ValueSource.WHOOP, "whoop"),
        (ValueSource.POLAR, "device"),  # never had one
        (ValueSource.DEVICE, "device"),
    ],
)
def test_the_source_the_client_showed_counts_only_when_the_athlete_has_had_it(
    shown: ValueSource, stored_as: str
) -> None:
    values = CheckinValues(3, 3, 3, hrv_ms=70, hrv_source=shown)  # no longer offered
    saved = with_sources(values, ALL, None, DeviceDay(), KNOWN)
    assert saved.hrv_source == stored_as


def test_withings_is_never_the_source_of_an_hrv_value() -> None:
    values = CheckinValues(3, 3, 3, hrv_ms=70, hrv_source=ValueSource.WITHINGS)
    saved = with_sources(values, ALL, None, DeviceDay(), {*KNOWN, "withings"})
    assert (saved.hrv_source, saved.hrv_method) == ("device", RMSSD)


def test_an_older_client_is_believed_to_send_typed_values_only_without_devices() -> None:
    sent = {"sleep_hours"}
    values = CheckinValues(3, 3, 3, sleep_hours=6)
    assert with_sources(values, sent, None, DeviceDay(), KNOWN).sleep_hours_source == "device"
    assert with_sources(values, sent, None, DeviceDay(), set()).sleep_hours_source is None


def test_an_unchanged_value_keeps_its_source_after_the_device_changed_its_mind() -> None:
    stored = CheckinValues(
        3,
        3,
        3,
        sleep_hours=8,
        hrv_ms=60,
        sleep_hours_source=ValueSource.WHOOP,
        hrv_source=ValueSource.WHOOP,
        hrv_method=RMSSD,
    )
    claimed = replace(stored, mood=5, sleep_hours_source=None, hrv_source=None)
    saved = with_sources(claimed, ALL, stored, DEVICE, KNOWN)
    assert (saved.sleep_hours, saved.sleep_hours_source, saved.mood) == (8, WHOOP, 5)
    assert (saved.hrv_source, saved.hrv_method) == (WHOOP, RMSSD)


def test_an_unchanged_typed_hrv_keeps_its_method_when_something_else_is_edited() -> None:
    stored = CheckinValues(3, 3, 3, hrv_ms=60, hrv_method=RMSSD)
    saved = with_sources(replace(stored, mood=5), ALL, stored, DEVICE, KNOWN)  # Apple: SDNN
    assert (saved.hrv_source, saved.hrv_method) == (None, RMSSD)


def test_a_client_without_the_fields_does_not_erase_them() -> None:
    whoop = ValueSource.WHOOP
    stored = CheckinValues(3, 3, 3, 8, 60, 50, False, whoop, whoop, RMSSD, whoop)
    saved = with_sources(CheckinValues(4, 4, 4), {"mood"}, stored, DeviceDay(), KNOWN)
    assert (saved.hrv_ms, saved.hrv_source, saved.hrv_method) == (60, WHOOP, RMSSD)
    assert (saved.resting_hr, saved.resting_hr_source) == (50, WHOOP)
    assert saved.sleep_hours is None  # both apps leave out an emptied field


def test_a_typed_hrv_without_a_device_is_rmssd() -> None:
    values = CheckinValues(3, 3, 3, hrv_ms=60)
    saved = with_sources(values, ALL, None, DeviceDay(), set())
    assert (saved.hrv_source, saved.hrv_method) == (None, RMSSD)


def test_another_device_starts_a_new_baseline_and_typing_does_not() -> None:
    whoop = CheckinValues(3, 3, 3, hrv_ms=60, hrv_source=ValueSource.WHOOP, hrv_method=RMSSD)
    apple = replace(whoop, hrv_source=ValueSource.APPLE_HEALTH, hrv_method=SDNN)
    typed = replace(whoop, hrv_source=None)
    assert new_baselines(TODAY, apple, _days([whoop] * 3)) == [HeartValue.HRV]
    assert new_baselines(TODAY, apple, _days([apple, whoop])) == []
    assert new_baselines(TODAY, typed, _days([whoop] * 3)) == []
    assert new_baselines(TODAY, whoop, []) == []
    assert new_baselines(TODAY, apple, _days([whoop], start=BASELINE_DAYS + 1)) == []


def test_only_the_heart_values_with_another_source_are_named() -> None:
    whoop = CheckinValues(
        3,
        3,
        3,
        hrv_ms=60,
        hrv_source=ValueSource.WHOOP,
        hrv_method=RMSSD,
        resting_hr=48,
        resting_hr_source=ValueSource.WHOOP,
    )
    polar_hrv = replace(whoop, hrv_source=ValueSource.POLAR)
    no_resting = replace(polar_hrv, resting_hr=None, resting_hr_source=None)
    other_resting = replace(whoop, resting_hr_source=ValueSource.APPLE_HEALTH)
    both = replace(polar_hrv, resting_hr_source=ValueSource.APPLE_HEALTH)
    before = _days([whoop] * 3)
    assert new_baselines(TODAY, polar_hrv, before) == [HeartValue.HRV]
    assert new_baselines(TODAY, no_resting, before) == [HeartValue.HRV]
    assert new_baselines(TODAY, other_resting, before) == [HeartValue.RESTING_HR]
    assert new_baselines(TODAY, both, before) == [HeartValue.HRV, HeartValue.RESTING_HR]


def test_resting_hr_baseline_on_uses_recent_window_and_minimum() -> None:
    assert (
        resting_hr_baseline_on(
            TODAY, [(TODAY, 48.0, None), (TODAY - timedelta(days=1), 50.0, None)]
        )
        is None
    )
    # Too old values (> BASELINE_DAYS) are ignored.
    old = [(TODAY - timedelta(days=BASELINE_DAYS + 1), 40.0, None)] * 5
    assert resting_hr_baseline_on(TODAY, old) is None
    # Includes ``on`` day, averages up to 7 newest non-null readings.
    entries: list[tuple[date, float | None, ValueSource | None]] = [
        (TODAY, 46.0, None),
        (TODAY - timedelta(days=1), None, None),
        (TODAY - timedelta(days=2), 48.0, None),
        (TODAY - timedelta(days=3), 50.0, None),
        (TODAY - timedelta(days=4), 52.0, None),
        (TODAY - timedelta(days=5), 54.0, None),
        (TODAY - timedelta(days=6), 56.0, None),
        (TODAY - timedelta(days=7), 58.0, None),
        (TODAY - timedelta(days=8), 80.0, None),  # 8th non-null value: excluded
    ]
    assert resting_hr_baseline_on(TODAY, entries) == pytest.approx(52.0)


def test_resting_hr_baseline_on_never_mixes_sources() -> None:
    old = [(TODAY - timedelta(days=n), 70.0, ValueSource.POLAR) for n in (5, 6, 7)]
    new = [(TODAY - timedelta(days=n), 45.0, ValueSource.WHOOP) for n in (0, 1, 2)]
    assert resting_hr_baseline_on(TODAY, old + new) == 45.0
    assert resting_hr_baseline_on(TODAY, old + new[:2]) == 70.0  # too few of the new one
    assert resting_hr_baseline_on(TODAY, old[:2] + new[:2]) is None  # four, but of two devices
