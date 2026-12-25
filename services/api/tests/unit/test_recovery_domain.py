"""Nights become day values: the day of waking, plausible values, one night per day."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest

from buddy_coach.recovery.domain import (
    DayValues,
    Night,
    Reading,
    RecoverySource,
    day_values,
    device_day,
)

NOW = datetime(2026, 12, 10, 18, 0, tzinfo=UTC)
ZURICH = "Europe/Zurich"
TODAY = date(2026, 12, 10)


def _night(end: str, hours: float = 8, asleep: float | None = None, **values: float) -> Night:
    ended = datetime.fromisoformat(f"2026-12-{end}+00:00")
    return Night(
        ended_at=ended,
        started_at=ended - timedelta(hours=hours),
        sleep_min=asleep if asleep is not None else hours * 60 - 30,
        **values,
    )


def _days(*nights: Night, zone: str | None = ZURICH) -> dict[date, DayValues]:
    return day_values(nights, zone, NOW)[0]


@pytest.mark.parametrize(
    ("zone", "day"),
    [
        (ZURICH, date(2026, 12, 10)),  # 23:30 UTC is 00:30 in Zurich
        ("America/New_York", date(2026, 12, 9)),
        (None, date(2026, 12, 9)),
    ],
)
def test_a_night_belongs_to_the_day_of_waking_in_the_athletes_time_zone(
    zone: str | None, day: date
) -> None:
    assert list(_days(_night("09T23:30"), zone=zone)) == [day]


def test_a_night_that_ends_before_midnight_and_goes_on_is_one_night() -> None:
    parts = [_night("09T22:30", 1, 55), _night("10T06:00", 6.5, 380)]  # up for an hour
    assert _days(*parts) == {TODAY: DayValues(sleep_min=435)}


def test_a_nap_never_counts() -> None:
    assert _days(_night("10T06:00", 7, 400), _night("10T14:00", 1.5, 80))[TODAY].sleep_min == 400


def test_a_nap_shortly_before_the_night_belongs_to_it() -> None:
    """Dozing off before bed cannot be told from getting up in the night."""
    nap = _night("09T19:00", 1, 50)
    assert _days(nap, _night("10T05:00", 8.5, 480))[TODAY].sleep_min == 530  # from 20:30
    assert _days(nap, _night("10T05:00", 7.5, 430))[TODAY].sleep_min == 430  # from 21:30


def test_two_recordings_of_the_same_night_are_not_added() -> None:
    watch, mat = _night("10T06:00", 8, 430), _night("10T06:10", 8, 445)
    assert _days(watch, mat)[TODAY].sleep_min == 445


def test_hrv_and_resting_hr_come_from_the_longest_part_that_has_them() -> None:
    short = _night("09T22:30", 1, 55, hrv_ms=30, resting_hr=66)
    long = _night("10T06:00", 6.5, 380, hrv_ms=71.26)
    assert _days(short, long)[TODAY] == DayValues(435, 71.3, 66)


def test_a_measurement_without_a_sleep_counts_for_its_day() -> None:
    assert _days(Night(ended_at=NOW, resting_hr=51)) == {TODAY: DayValues(resting_hr=51)}


@pytest.mark.parametrize(
    "night",
    [
        _night("10T06:00", 1, 40),  # under an hour
        _night("10T06:00", 20, 17 * 60),  # over 16 hours
        _night("10T06:00", 2, 300),  # asleep longer than in bed
        _night("10T06:00", -1, 60),  # ends before it starts
        Night(ended_at=NOW + timedelta(hours=2), sleep_min=400),  # in the future
        Night(ended_at=NOW - timedelta(days=31), sleep_min=400),  # no longer kept
        Night(ended_at=NOW, hrv_ms=4),
        Night(ended_at=NOW, hrv_ms=301),
        Night(ended_at=NOW, resting_hr=24),
        Night(ended_at=NOW, resting_hr=121),
        Night(ended_at=NOW, hrv_ms=float("nan")),
    ],
)
def test_implausible_values_are_left_out(night: Night) -> None:
    assert _days(night) == {}


def test_one_implausible_value_keeps_the_others_and_unusable_nights_are_counted() -> None:
    good = _night("10T06:00", 8, 420, hrv_ms=900, resting_hr=50)
    days, skipped = day_values([good, Night(ended_at=NOW, resting_hr=500)], ZURICH, NOW)
    assert days == {TODAY: DayValues(sleep_min=420, resting_hr=50)}
    assert skipped == 1


def test_each_value_comes_from_the_first_source_in_order_that_has_it() -> None:
    offered = device_day(
        {
            RecoverySource.APPLE_HEALTH: DayValues(400, 48.4, 55),
            RecoverySource.WITHINGS: DayValues(437),
            RecoverySource.WHOOP: DayValues(hrv_ms=61.5),
        }
    )
    assert offered.sleep_hours == Reading(7.3, RecoverySource.WITHINGS)
    assert offered.hrv_ms == Reading(62, RecoverySource.WHOOP)
    assert offered.resting_hr == Reading(55, RecoverySource.APPLE_HEALTH)
    assert device_day({}).sleep_hours is None  # nothing is normal
