from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.workouts.domain import ActivityType, WorkoutSource
from buddy_coach.workouts.fit import (
    FitNoActivityError,
    FitUnreadableError,
    activity_for,
    workouts_from_fit,
)
from buddy_coach.workouts.schemas import RejectedWorkout
from tests.support import FIT_RUN as RUN
from tests.support import FIT_START as START
from tests.support import fit_file


def test_a_watch_session_becomes_a_workout() -> None:
    [workout] = workouts_from_fit(fit_file(RUN))
    assert workout.source is WorkoutSource.FIT_FILE
    assert (workout.activity, workout.started_at, workout.duration_min) == (
        ActivityType.TRAIL_RUNNING,
        START,
        49.2,
    )
    assert (workout.distance_km, workout.elevation_gain_m) == (10.2, 120)
    assert (workout.avg_hr, workout.max_hr, workout.kcal) == (152, 175, 720)


def test_the_same_file_gives_the_same_ids_and_each_session_its_own() -> None:
    bike = {
        **RUN,
        "sport": "cycling",
        "sub_sport": "indoor_cycling",
        "start_time": START + timedelta(hours=2),
    }
    first = workouts_from_fit(fit_file(RUN, bike))
    again = workouts_from_fit(fit_file(RUN, bike))
    assert [w.external_id for w in first] == [w.external_id for w in again]
    assert len({w.external_id for w in first}) == 2
    assert first[1].activity is ActivityType.INDOOR_CYCLING


def test_sports_map_with_sub_sports_first_and_other_as_fallback() -> None:
    assert activity_for("training", "strength_training") is ActivityType.STRENGTH
    assert activity_for("alpine_skiing", "backcountry") is ActivityType.SKI_TOURING
    assert activity_for("alpine_skiing", "generic") is ActivityType.ALPINE_SKIING
    assert activity_for("sailing", None) is ActivityType.OTHER


def test_other_files_are_refused() -> None:
    with pytest.raises(FitUnreadableError, match="not a FIT, GPX or TCX file"):
        workouts_from_fit(b"<gpx></gpx>")
    with pytest.raises(FitUnreadableError, match="damaged"):
        workouts_from_fit(fit_file(RUN)[:-8])
    with pytest.raises(FitUnreadableError, match="Export it again"):  # what to do
        workouts_from_fit(b"<gpx></gpx>")
    with pytest.raises(FitNoActivityError, match="no activity"):
        workouts_from_fit(fit_file())
    with pytest.raises(ValidationFailedError, match="not plausible"):
        workouts_from_fit(fit_file({**RUN, "total_distance": 2_000_000}))


def test_an_impossible_heart_rate_counts_as_not_measured() -> None:
    [high_max] = workouts_from_fit(fit_file({**RUN, "max_heart_rate": 245}))
    assert (high_max.avg_hr, high_max.max_hr) == (152, None)
    [high_avg] = workouts_from_fit(fit_file({**RUN, "avg_heart_rate": 250}))
    assert (high_avg.avg_hr, high_avg.max_hr) == (None, 175)
    [low_max] = workouts_from_fit(fit_file({**RUN, "max_heart_rate": 100}))
    assert (low_max.avg_hr, low_max.max_hr) == (152, 152)
    [limits] = workouts_from_fit(fit_file({**RUN, "avg_heart_rate": 230, "max_heart_rate": 240}))
    assert (limits.avg_hr, limits.max_hr) == (230, 240)


def test_a_transition_of_a_few_seconds_is_skipped_and_named() -> None:
    transition = {**RUN, "total_timer_time": 2, "total_elapsed_time": 2}
    unset = {**RUN, "start_time": datetime(1989, 12, 31, tzinfo=START.tzinfo)}
    rejected: list[RejectedWorkout] = []
    workouts = workouts_from_fit(fit_file(RUN, transition, RUN, unset), rejected)
    assert [w.external_id.rsplit("-", 1)[1] for w in workouts] == ["0", "2"]
    assert [(r.index, r.reason) for r in rejected] == [
        (1, "duration_min: too_short"),
        (3, "started_at: missing"),
    ]
    with pytest.raises(FitNoActivityError):
        workouts_from_fit(fit_file(transition))


def test_a_re_export_of_the_same_activity_keeps_its_ids() -> None:
    first = workouts_from_fit(fit_file(RUN))
    exported_again = workouts_from_fit(fit_file({**RUN, "total_calories": 721}))  # other bytes
    assert first[0].external_id == exported_again[0].external_id


def test_too_many_sessions_and_unset_clocks() -> None:
    with pytest.raises(ValidationFailedError, match="at most 500 sessions"):
        workouts_from_fit(fit_file(*[RUN] * 501))
    unset = {**RUN, "start_time": datetime(1989, 12, 31, tzinfo=START.tzinfo)}
    with pytest.raises(FitNoActivityError, match="no activity"):
        workouts_from_fit(fit_file(unset))
