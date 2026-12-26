from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

import pytest

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.science.training import RampVerdict, max_hr_tanaka, rpe_from_heart_rate
from buddy_coach.workouts.domain import (
    MAX_RANGE_DAYS,
    ActivityType,
    LoadSource,
    WorkoutSource,
    count_once,
    load_summary,
    session_load,
    validate_range,
)

TODAY = date(2026, 11, 19)


def test_athletes_rpe_wins() -> None:
    result = session_load(ActivityType.RUNNING, 60, rpe=7, avg_hr=150, age_years=28)
    assert (result.load, result.rpe, result.source) == (420, 7, LoadSource.RPE)


def test_heart_rate_estimates_effort_when_no_rpe() -> None:
    # 28 years: max 188.4; rest 60; 160 bpm = 78 % reserve -> RPE ~5.8
    result = session_load(ActivityType.CYCLING, 60, rpe=None, avg_hr=160, age_years=28)
    assert result.source is LoadSource.HEART_RATE
    assert result.rpe == pytest.approx(5.8, abs=0.1)
    assert result.load == pytest.approx(60 * result.rpe, abs=1)


@pytest.mark.parametrize(
    ("activity", "rpe"),
    [(ActivityType.WALKING, 2), (ActivityType.HIIT, 7), (ActivityType.ROWING, 4)],
)
def test_typical_effort_when_nothing_is_known(activity: ActivityType, rpe: float) -> None:
    result = session_load(activity, 30, rpe=None, avg_hr=None, age_years=None)
    assert (result.rpe, result.source, result.load) == (rpe, LoadSource.TYPICAL, 30 * rpe)


@pytest.mark.parametrize(
    "activity", [ActivityType.STRENGTH, ActivityType.HIIT, ActivityType.CLIMBING, ActivityType.YOGA]
)
def test_heart_rate_does_not_lower_intermittent_work(activity: ActivityType) -> None:
    with_hr = session_load(activity, 60, rpe=None, avg_hr=110, age_years=28)
    without_hr = session_load(activity, 60, rpe=None, avg_hr=None, age_years=28)
    assert with_hr == without_hr
    assert with_hr.source is LoadSource.TYPICAL


def test_swimming_uses_a_lower_maximum_heart_rate() -> None:
    swim = session_load(ActivityType.SWIMMING, 60, rpe=None, avg_hr=150, age_years=28)
    run = session_load(ActivityType.RUNNING, 60, rpe=None, avg_hr=150, age_years=28)
    assert swim.rpe > run.rpe


def test_a_measured_maximum_beats_the_age_formula() -> None:
    measured = session_load(
        ActivityType.RUNNING, 60, rpe=None, avg_hr=170, age_years=28, max_hr=200
    )
    predicted = session_load(ActivityType.RUNNING, 60, rpe=None, avg_hr=170, age_years=28)
    assert measured.rpe < predicted.rpe


def test_heart_rate_needs_an_age() -> None:
    result = session_load(ActivityType.RUNNING, 30, rpe=None, avg_hr=150, age_years=None)
    assert result.source is LoadSource.TYPICAL


@pytest.mark.parametrize(("avg_hr", "rpe"), [(50, 1), (124, 3.0), (188, 8.0), (230, 8.0)])
def test_rpe_from_heart_rate_is_bounded(avg_hr: float, rpe: float) -> None:
    assert rpe_from_heart_rate(avg_hr, 60, max_hr_tanaka(28)) == pytest.approx(rpe, abs=0.1)


def test_max_hr_and_rpe_reject_nonsense() -> None:
    with pytest.raises(ValueError, match="age"):
        max_hr_tanaka(5)
    with pytest.raises(ValueError, match="rest_hr"):
        rpe_from_heart_rate(150, 190, 180)


def test_range_rules() -> None:
    validate_range(TODAY - timedelta(days=MAX_RANGE_DAYS - 1), TODAY)
    with pytest.raises(ValidationFailedError):
        validate_range(TODAY, TODAY - timedelta(days=1))
    with pytest.raises(ValidationFailedError):
        validate_range(TODAY - timedelta(days=MAX_RANGE_DAYS), TODAY)


def test_load_summary_builds_fitness_from_history_and_flags_steep_weeks() -> None:
    steady = {TODAY - timedelta(days=n): 300.0 for n in range(14, 100)}
    last_week = {TODAY - timedelta(days=n): 300.0 for n in range(7, 14)}
    this_week = {TODAY - timedelta(days=n): 600.0 for n in range(7)}
    summary = load_summary({**steady, **last_week, **this_week}, TODAY, 28, "intermediate")

    assert len(summary.days) == 28
    assert summary.days[-1].day == TODAY
    assert summary.days[0].fitness > 200  # history before the window counts
    assert (summary.last_week_load, summary.this_week_load) == (2100, 4200)
    assert summary.ramp.verdict is RampVerdict.TOO_STEEP
    assert summary.acute_chronic_ratio is not None
    assert summary.acute_chronic_ratio > 1.3


def test_load_summary_without_training() -> None:
    summary = load_summary({}, TODAY, 7, "beginner")
    assert summary.acute_chronic_ratio is None
    assert summary.ramp.verdict is RampVerdict.OK
    assert all(d.load == 0 for d in summary.days)


@dataclass(frozen=True)
class _FakeSession:
    source: WorkoutSource
    activity: ActivityType
    day: date
    started_at: datetime
    duration_min: float
    kcal: float | None
    load_source: LoadSource


def test_count_once_prefer_load_keeps_higher_fidelity_and_handles_midnight() -> None:
    start = datetime(2026, 11, 18, 23, 40, tzinfo=UTC)
    device_typical = _FakeSession(
        WorkoutSource.WHOOP,
        ActivityType.STRENGTH,
        date(2026, 11, 18),
        start,
        60,
        400,
        LoadSource.TYPICAL,
    )
    device_hr = _FakeSession(
        WorkoutSource.APPLE_HEALTH,
        ActivityType.STRENGTH,
        date(2026, 11, 19),
        start + timedelta(minutes=5),
        58,
        None,
        LoadSource.HEART_RATE,
    )
    # Device overlap across midnight: prefer_load keeps HEART_RATE over kcal-bearing TYPICAL.
    assert count_once([device_typical, device_hr], prefer_load=True) == [device_hr]
    # Default nutrition mode still prefers the entry with kcal.
    assert count_once([device_typical, device_hr]) == [device_typical]

    manual_rpe = _FakeSession(
        WorkoutSource.MANUAL,
        ActivityType.STRENGTH,
        date(2026, 11, 18),
        start,
        60,
        None,
        LoadSource.RPE,
    )
    # Manual entry with RPE beats matched device entry without RPE in training-load mode.
    assert count_once([device_typical, manual_rpe], prefer_load=True) == [manual_rpe]
    # Default nutrition mode keeps the device entry.
    assert count_once([device_typical, manual_rpe]) == [device_typical]

    # Two typed-in sessions never deduplicate against each other.
    manual_two = _FakeSession(
        WorkoutSource.MANUAL,
        ActivityType.STRENGTH,
        date(2026, 11, 18),
        start,
        45,
        None,
        LoadSource.RPE,
    )
    assert len(count_once([manual_rpe, manual_two], prefer_load=True)) == 2
