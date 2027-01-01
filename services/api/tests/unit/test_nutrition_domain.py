from __future__ import annotations

import random
import uuid
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta

import pytest

from buddy_coach.core.clock import local_date
from buddy_coach.nutrition.domain import (
    ACTIVITY_MET,
    HealthNote,
    MovementNote,
    TargetReason,
    TodayTargets,
    TrainingNote,
    count_once,
    energy_goal,
    estimated_training_kcal,
    same_workout,
    targets_for,
    workout_kcal,
)
from buddy_coach.nutrition.service import NutritionService
from buddy_coach.profile.domain import (
    AthleteSnapshot,
    DailyMovement,
    ExperienceLevel,
    GoalType,
    Sex,
)
from buddy_coach.science.nutrition import (
    WATCH_ENERGY_DISCOUNT,
    DailyIntake,
    EnergyGoal,
    TargetNote,
    WeightEntry,
)
from buddy_coach.workouts.domain import ActivityType, TrainingSession, WorkoutSource

TODAY = date(2026, 11, 19)
ASSUMED = TargetReason(MovementNote.ASSUMED)
"""The last reason of an athlete who has not said how they move outside training."""


def _athlete(goal: GoalType | None, **overrides: object) -> AthleteSnapshot:
    values: dict[str, object] = {
        "birth_year": 1998,
        "sex": Sex.MALE,
        "height_cm": 182,
        "weight_kg": 79,
        "timezone": "Europe/Zurich",
        "experience": ExperienceLevel.INTERMEDIATE,
        "available_days_per_week": 5,
        "minutes_per_session": 60,
        "primary_goal": goal,
    }
    values.update(overrides)
    return AthleteSnapshot(**values)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("goal", "expected"),
    [
        (GoalType.LOSE_WEIGHT, EnergyGoal.LOSE),
        (GoalType.GAIN_WEIGHT, EnergyGoal.GAIN),
        (GoalType.ENDURANCE_EVENT, EnergyGoal.MAINTAIN),
        (None, EnergyGoal.MAINTAIN),
    ],
)
def test_goal_sets_the_energy_direction(goal: GoalType | None, expected: EnergyGoal) -> None:
    assert energy_goal(goal) is expected


def test_training_energy_comes_from_the_planned_week() -> None:
    # 5 x 60 min = ~43 min a day at 6 MET for 79 kg: (6-1) x 3.5 x 79 x 5 / 1000 = 6.9 kcal/min.
    assert estimated_training_kcal(79, 5, 60) == pytest.approx(296, abs=1)
    assert estimated_training_kcal(79, 0, 60) == 0
    # Available time is capped at 180 min a day, so 7 x 600 min counts like 7 x 180.
    assert estimated_training_kcal(79, 7, 600) == estimated_training_kcal(79, 7, 180)


def test_planned_training_raises_the_targets_and_is_explained() -> None:
    rest = targets_for(_athlete(None, available_days_per_week=0), TODAY).targets
    result = targets_for(_athlete(None), TODAY)
    trained = result.targets
    # The engine discounts training energy (it is often overestimated).
    expected = estimated_training_kcal(79, 5, 60) * WATCH_ENERGY_DISCOUNT
    assert trained.kcal - rest.kcal == pytest.approx(expected, abs=2)
    assert result.training_estimated
    assert result.reasons == (TargetReason(TrainingNote.PLANNED, kcal=222, minutes=43), ASSUMED)


def test_losing_weight_eats_below_maintenance_and_keeps_protein_high() -> None:
    maintain = targets_for(_athlete(None), TODAY).targets
    losing = targets_for(_athlete(GoalType.LOSE_WEIGHT), TODAY)
    lose = losing.targets
    assert losing.goal is EnergyGoal.LOSE
    assert lose.kcal < maintain.kcal == maintain.maintenance_kcal
    assert lose.protein_g > maintain.protein_g


def test_safety_floor_is_applied_and_explained() -> None:
    small = _athlete(
        GoalType.LOSE_WEIGHT,
        sex=Sex.FEMALE,
        weight_kg=42,
        height_cm=150,
        available_days_per_week=1,
        minutes_per_session=10,
    )
    result = targets_for(small, TODAY)
    t = result.targets
    assert t.floor_applied
    assert t.kcal >= 1200
    assert TargetReason(TargetNote.SAFE_MINIMUM) in result.reasons


def test_macros_add_up_to_the_calories() -> None:
    t = targets_for(_athlete(GoalType.GAIN_WEIGHT), TODAY).targets
    assert abs(t.protein_g * 4 + t.carbs_g * 4 + t.fat_g * 9 - t.kcal) <= 15


@pytest.mark.parametrize(
    ("timezone", "now", "expected"),
    [
        ("Europe/Zurich", datetime(2026, 11, 18, 23, 30, tzinfo=UTC), date(2026, 11, 19)),
        ("America/New_York", datetime(2026, 11, 19, 3, 0, tzinfo=UTC), date(2026, 11, 18)),
        (None, datetime(2026, 11, 18, 23, 30, tzinfo=UTC), date(2026, 11, 18)),
    ],
)
def test_local_date(timezone: str | None, now: datetime, expected: date) -> None:
    assert local_date(now, timezone) == expected


class FakeAthletes:
    def __init__(self, athlete: AthleteSnapshot | None) -> None:
        self._athlete = athlete

    async def athlete_snapshot(self, user_id: uuid.UUID) -> AthleteSnapshot | None:
        return self._athlete


class FakeTraining:
    """No workouts; remembers the days asked for."""

    asked: tuple[date, date] | None = None

    async def sessions(
        self, user_id: uuid.UUID, start: date, end: date
    ) -> Sequence[TrainingSession]:
        self.asked = (start, end)
        return []


class FakePause:
    """The app shows food numbers."""

    async def food_numbers_paused(self, user_id: uuid.UUID) -> bool:
        return False


async def test_targets_use_the_athletes_day_and_birthday() -> None:
    # 03:00 UTC on 1 Jan is still 31 Dec in New York: the athlete born in 1998 is 28, not 29.
    athlete = _athlete(None, timezone="America/New_York")
    training = FakeTraining()
    service = NutritionService(
        FakeAthletes(athlete),
        training,
        now=lambda: datetime(2027, 1, 1, 3, 0, tzinfo=UTC),
        pause=FakePause(),
    )
    out = await service.targets_today(uuid.uuid4())
    assert out.day == date(2026, 12, 31)
    assert training.asked == (date(2026, 12, 3), date(2026, 12, 31))  # the measured 28 days
    expected = targets_for(athlete, date(2026, 12, 31)).targets
    assert out.kcal == expected.kcal
    assert out.training_kcal_estimated


def _session(
    minutes: float = 60,
    *,
    activity: ActivityType = ActivityType.RUNNING,
    source: WorkoutSource = WorkoutSource.MANUAL,
    kcal: float | None = None,
    days_ago: int = 0,
    hour: int = 7,
    minute: int = 0,
) -> TrainingSession:
    day = TODAY - timedelta(days=days_ago)
    return TrainingSession(
        source=source,
        activity=activity,
        day=day,
        started_at=datetime.combine(day, time(hour, minute), tzinfo=UTC),
        duration_min=minutes,
        kcal=kcal,
    )


def _today(*sessions: TrainingSession, **athlete: object) -> TodayTargets:
    return targets_for(_athlete(None, **athlete), TODAY, sessions)


KCAL_PER_MET_MIN = 3.5 * 79 * 5 / 1000
"""1.38 kcal a minute per MET at 79 kg."""


def test_a_whole_session_replaces_the_planned_estimate() -> None:
    result = _today(_session(60))
    # (9.3 - 1) MET x 60 min, 75% of it; the 222 kcal of the plan are gone, not added to.
    counted = round(8.3 * 60 * KCAL_PER_MET_MIN * 0.75)
    assert result.reasons == (TargetReason(TrainingNote.LOGGED, kcal=counted, minutes=60), ASSUMED)
    assert not result.training_estimated
    no_training = _today(available_days_per_week=0).targets.kcal
    assert result.targets.kcal - no_training == pytest.approx(counted, abs=1)


@pytest.mark.parametrize(
    ("minutes", "activity"), [(20, ActivityType.YOGA), (60, ActivityType.STRENGTH)]
)
def test_training_below_the_estimate_keeps_the_estimate(
    minutes: float, activity: ActivityType
) -> None:
    result = _today(_session(minutes, activity=activity))
    assert result.training_estimated
    assert result.targets == _today().targets
    assert result.reasons == (
        TargetReason(TrainingNote.BELOW_PLAN, kcal=222, minutes=round(minutes)),
        ASSUMED,
    )


def test_more_training_never_lowers_the_target() -> None:
    """Adding a workout or minutes, whatever the plan, the weight and the days before."""
    rng = random.Random(87)  # noqa: S311  # repeatable test data
    typed = [a for a in ActivityType if a is not ActivityType.ROWING]
    for _ in range(400):
        athlete: dict[str, object] = {
            "available_days_per_week": rng.randint(1, 7),
            "minutes_per_session": rng.randint(10, 600),
            "weight_kg": rng.randint(40, 200),
        }
        # A recorded row at night, so no typed-in workout is a copy of it.
        row = _session(
            50, activity=ActivityType.ROWING, source=WorkoutSource.POLAR, kcal=rng.randint(1, 900)
        )
        before = [_session(60, days_ago=n) for n in range(1, 7) if rng.random() < 0.6]
        today = [row] if rng.random() < 0.5 else []
        last = _today(*before, **athlete).targets.kcal
        for _ in range(4):
            minutes = rng.randint(1, 240)
            activity, minute = rng.choice(typed), rng.randint(0, 59)
            for length in (minutes, minutes + 1, minutes + rng.randint(2, 200)):
                new = _session(length, activity=activity, hour=18, minute=minute)
                kcal = _today(*before, *today, new, **athlete).targets.kcal
                assert kcal >= last
                last = kcal
            today.append(new)


def test_a_short_hard_session_counts_once_it_passes_the_estimate() -> None:
    result = _today(_session(30))  # 344 kcal net against 296 planned
    assert result.reasons[0].code is TrainingNote.LOGGED
    assert result.targets.kcal > _today().targets.kcal


def test_several_workouts_of_a_day_add_up() -> None:
    ride = _session(45, activity=ActivityType.CYCLING, hour=17)
    both = _today(_session(60), ride)
    assert both.reasons == (TargetReason(TrainingNote.LOGGED, kcal=796, minutes=105), ASSUMED)


def test_walks_are_daily_movement_and_never_added() -> None:
    walk = _session(180, activity=ActivityType.WALKING, kcal=900)
    alone = _today(walk)
    assert alone.targets == _today().targets
    assert [r.code for r in alone.reasons] == [
        TrainingNote.PLANNED,
        TrainingNote.WALKING_INCLUDED,
        MovementNote.ASSUMED,
    ]
    with_run = _today(walk, _session(60, hour=15))
    assert with_run.targets == _today(_session(60)).targets


def test_a_rest_day_after_the_planned_training_days_adds_nothing() -> None:
    week = [_session(60, days_ago=n) for n in range(1, 6)]
    result = _today(*week)
    assert result.reasons == (TargetReason(TrainingNote.PLAN_DONE), ASSUMED)
    assert result.training_estimated
    assert result.targets == _today(available_days_per_week=0).targets
    # A workout on top of the plan counts from its first minute.
    extra = _today(*week, _session(20, activity=ActivityType.YOGA))
    assert extra.reasons[0] == TargetReason(TrainingNote.LOGGED, kcal=27, minutes=20)


@pytest.mark.parametrize(
    "week",
    [
        [_session(60, days_ago=n) for n in range(1, 5)],  # one training day still to come
        [_session(60, days_ago=n) for n in (1, 2, 3, 4, 7)],  # the fifth is over a week old
        [_session(44, days_ago=n) for n in range(1, 7)],  # none was a whole session
        [_session(60, days_ago=1, hour=h) for h in (6, 8, 10, 12, 14)],  # one day, not five
        [_session(60, days_ago=n, activity=ActivityType.WALKING) for n in range(1, 7)],
    ],
)
def test_the_estimate_stays_while_the_plan_is_not_done(week: list[TrainingSession]) -> None:
    assert _today(*week).targets == _today().targets


def test_the_training_of_a_regular_week_is_counted_once() -> None:
    """Five training days and two rest days: over the week the targets hold exactly the training
    done, nothing of the estimate on top."""
    base = _today(available_days_per_week=0).targets.kcal
    training_days = {0, 1, 2, 3, 4}  # of each 7-day cycle
    total = 0
    for offset in range(7):
        days_ago = [n for n in range(7) if (offset - n) % 7 in training_days]
        total += _today(*(_session(60, days_ago=n) for n in days_ago)).targets.kcal - base
    assert total == pytest.approx(5 * 516, abs=7)


@pytest.mark.parametrize(
    ("source", "kcal", "expected"),
    [
        (WorkoutSource.APPLE_HEALTH, 600, 600),  # active energy as documented
        (WorkoutSource.HEALTH_CONNECT, 600, 600),
        (WorkoutSource.POLAR, 600, 600 - 60 * KCAL_PER_MET_MIN),  # rest is taken off
        (WorkoutSource.FIT_FILE, 600, 600 - 60 * KCAL_PER_MET_MIN),
        (WorkoutSource.POLAR, 90, 8.3 * 60 * KCAL_PER_MET_MIN),  # 7 kcal net: unusable
        (WorkoutSource.APPLE_HEALTH, 172, 8.3 * 60 * KCAL_PER_MET_MIN),  # just below a quarter
        (WorkoutSource.APPLE_HEALTH, 173, 173),
        (WorkoutSource.POLAR, 50, 8.3 * 60 * KCAL_PER_MET_MIN),  # below rest: no usable value
        (WorkoutSource.APPLE_HEALTH, 0, 8.3 * 60 * KCAL_PER_MET_MIN),
        (WorkoutSource.APPLE_HEALTH, None, 8.3 * 60 * KCAL_PER_MET_MIN),
    ],
)
def test_the_sources_calories_are_used_net_of_rest(
    source: WorkoutSource, kcal: float | None, expected: float
) -> None:
    assert workout_kcal(_session(source=source, kcal=kcal), 79) == (pytest.approx(expected), False)


def test_low_calories_of_an_unknown_activity_are_used() -> None:
    """Our estimate for "other" is a guess, so it must not replace what the device measured."""
    low = _session(activity=ActivityType.OTHER, source=WorkoutSource.WHOOP, kcal=185)
    net = 185 - 60 * KCAL_PER_MET_MIN
    assert workout_kcal(low, 79) == (pytest.approx(net), False)
    below_rest = _session(activity=ActivityType.OTHER, source=WorkoutSource.WHOOP, kcal=50)
    assert workout_kcal(below_rest, 79)[0] == pytest.approx(5 * 60 * KCAL_PER_MET_MIN)


def test_implausible_calories_are_limited_and_said() -> None:
    own = 8.3 * 60 * KCAL_PER_MET_MIN
    wild = _session(source=WorkoutSource.APPLE_HEALTH, kcal=5000)
    assert workout_kcal(wild, 79) == (pytest.approx(2 * own), True)
    result = _today(wild)
    assert TargetReason(TrainingNote.WORKOUT_KCAL_CAPPED) in result.reasons
    assert result.reasons[0].kcal == round(2 * own * 0.75)
    fine = _today(_session(source=WorkoutSource.APPLE_HEALTH, kcal=1300))
    assert TargetReason(TrainingNote.WORKOUT_KCAL_CAPPED) not in fine.reasons


def test_a_watch_left_running_all_day_hits_the_plausible_maximum() -> None:
    result = _today(_session(1440), weight_kg=300)
    assert result.targets.maintenance_kcal == 6000
    assert result.reasons[-1] == TargetReason(TargetNote.MAINTENANCE_CAPPED)
    # The reason names what the target really includes, not the uncut training energy.
    resting_day = _today(available_days_per_week=0, weight_kg=300).targets.kcal
    assert result.reasons[0].kcal == pytest.approx(6000 - resting_day, abs=1)


@pytest.mark.parametrize("goal", [GoalType.LOSE_WEIGHT, None])
@pytest.mark.parametrize("weight", [30, 42, 79, 300])
def test_no_workout_ever_moves_the_target_below_the_floor(
    goal: GoalType | None, weight: float
) -> None:
    athlete = _athlete(goal, sex=Sex.FEMALE, weight_kg=weight, height_cm=150)
    resting = 10 * weight + 6.25 * 150 - 5 * 28 - 161
    week = [_session(60, days_ago=n) for n in range(1, 7)]
    for sessions in (
        [],
        week,
        [*week, _session(1, activity=ActivityType.YOGA)],
        [_session(60, source=WorkoutSource.POLAR, kcal=1)],
        [_session(60, source=WorkoutSource.APPLE_HEALTH, kcal=1)],
    ):
        assert targets_for(athlete, TODAY, sessions).targets.kcal >= round(max(resting, 1200))


WATCH = _session(60, source=WorkoutSource.APPLE_HEALTH, kcal=600, hour=7)


@pytest.mark.parametrize(
    ("other", "same"),
    [
        (_session(58, source=WorkoutSource.WHOOP, kcal=640, hour=7, minute=1), True),
        (_session(20, source=WorkoutSource.WHOOP, kcal=200, hour=7, minute=30), True),  # inside
        (_session(60, source=WorkoutSource.WHOOP, kcal=640, hour=7, minute=31), False),
        (_session(60, source=WorkoutSource.WHOOP, kcal=640, hour=8), False),  # right after
        (_session(50, hour=12), True),  # typed in later, the form starts at now
        (_session(44, hour=12), False),  # clearly shorter
        (_session(60, hour=12, activity=ActivityType.CYCLING), False),
        (_session(50, hour=12, activity=ActivityType.TRAIL_RUNNING), True),  # another name for it
        (_session(50, activity=ActivityType.OTHER), True),  # overlaps, activity not said
        (_session(50, hour=12, activity=ActivityType.OTHER), False),
        (_session(30, activity=ActivityType.STRENGTH, minute=20), False),  # typed late
        (_session(60, hour=12, days_ago=1), False),
        (_session(60, hour=12, source=WorkoutSource.APPLE_HEALTH, kcal=600), False),  # two runs
    ],
)
def test_a_workout_recorded_twice_is_recognised(other: TrainingSession, same: bool) -> None:
    assert same_workout(WATCH, other) is same_workout(other, WATCH) is same


def test_a_workout_recorded_twice_counts_once_whatever_the_order() -> None:
    whoop = _session(62, source=WorkoutSource.WHOOP, hour=7)  # longer, but without calories
    typed = _session(65, hour=12)
    for entries in ([WATCH, whoop, typed], [typed, whoop, WATCH]):
        assert count_once(entries) == [WATCH]
    result = _today(typed, whoop, WATCH)
    assert result.targets == _today(WATCH).targets
    assert TargetReason(TrainingNote.SAME_WORKOUT) in result.reasons


@pytest.mark.parametrize("activity", [ActivityType.RUNNING, ActivityType.STRENGTH])
def test_workouts_typed_in_one_after_the_other_all_count(activity: ActivityType) -> None:
    first, second = _session(60, activity=activity), _session(30, minute=1)
    assert not same_workout(first, second)
    assert len(count_once([first, second])) == 2
    result = _today(first, second)
    assert result.reasons[0].minutes == 90
    assert TargetReason(TrainingNote.SAME_WORKOUT) not in result.reasons


def test_a_short_recording_does_not_replace_the_whole_workout() -> None:
    typed = _session(90)
    fragment = _session(10, source=WorkoutSource.WHOOP, kcal=80, minute=20)
    other_fragment = _session(12, source=WorkoutSource.POLAR, kcal=90, minute=50)
    assert count_once([fragment, typed, other_fragment]) == [typed]
    recorded = _session(90, source=WorkoutSource.APPLE_HEALTH)  # without calories
    assert count_once([fragment, recorded]) == [recorded]


def test_a_recording_of_everything_gives_way_to_its_parts_with_calories() -> None:
    bike = _session(120, activity=ActivityType.CYCLING, source=WorkoutSource.FIT_FILE, kcal=900)
    run = _session(28, source=WorkoutSource.FIT_FILE, kcal=300, hour=9)
    whole = _session(150, activity=ActivityType.OTHER, source=WorkoutSource.WHOOP)
    assert count_once([whole, run, bike]) == [bike, run]


def test_a_recording_stands_for_one_typed_in_workout_only() -> None:
    typed = [_session(60, hour=12), _session(60, hour=12, minute=1)]
    assert len(count_once([WATCH, *typed])) == 2
    evening = _session(60, source=WorkoutSource.APPLE_HEALTH, kcal=500, hour=18)
    assert set(count_once([WATCH, evening, *typed])) == {WATCH, evening}


def test_every_activity_has_a_plausible_intensity() -> None:
    # Walking never gets here and "other" and ski touring count like a planned session.
    assert set(ActivityType) - set(ACTIVITY_MET) == {
        ActivityType.WALKING,
        ActivityType.OTHER,
        ActivityType.SKI_TOURING,
    }
    assert all(1 < met <= 10 for met in ACTIVITY_MET.values())


@pytest.mark.parametrize(
    ("choice", "kcal", "note"),
    [
        (None, 2552, MovementNote.ASSUMED),
        (DailyMovement.MOSTLY_SITTING, 2732, MovementNote.MOSTLY_SITTING),
        (DailyMovement.PARTLY_ON_FEET, 3090, MovementNote.PARTLY_ON_FEET),
        (DailyMovement.MOSTLY_ON_FEET, 3449, MovementNote.MOSTLY_ON_FEET),
        (DailyMovement.PHYSICAL_WORK, 3807, MovementNote.PHYSICAL_WORK),
    ],
)
def test_daily_movement_sets_the_target_and_is_named(
    choice: DailyMovement | None, kcal: int, note: MovementNote
) -> None:
    # Resting 1,792.5 kcal x 1.3 / 1.4 / 1.6 / 1.8 / 2.0, plus 222 kcal of planned training.
    result = _today(daily_movement=choice)
    assert result.targets.kcal == pytest.approx(kcal, abs=1)
    assert result.reasons[1:] == (TargetReason(note),)
    # Training is the same on top of every choice, and a walk is never added to it.
    walk = _session(180, activity=ActivityType.WALKING, kcal=900)
    assert result.reasons[0] == _today().reasons[0]
    assert _today(walk, daily_movement=choice).targets == result.targets


def test_daily_movement_never_goes_under_the_safe_minimum() -> None:
    small = _athlete(
        GoalType.LOSE_WEIGHT,
        sex=Sex.FEMALE,
        weight_kg=35,
        height_cm=150,
        available_days_per_week=1,
        minutes_per_session=10,
        daily_movement=DailyMovement.MOSTLY_SITTING,
    )
    result = targets_for(small, TODAY)
    assert result.targets.floor_applied
    assert result.targets.kcal == 1200
    assert result.reasons[-1] == TargetReason(TargetNote.SAFE_MINIMUM)


def test_physical_work_alone_can_reach_the_maximum_and_leaves_no_room_for_training() -> None:
    result = _today(_session(60), daily_movement=DailyMovement.PHYSICAL_WORK, weight_kg=300)
    assert result.targets.maintenance_kcal == 6000
    assert result.reasons[0].kcal == 0  # never negative
    assert result.reasons[-1] == TargetReason(TargetNote.MAINTENANCE_CAPPED)


def test_adaptive_maintenance_replaces_formula_and_adds_only_todays_extra_training() -> None:
    days = [TODAY - timedelta(days=n) for n in range(1, 29)]
    # 2100 kcal sits inside formula_avg's +/-25% clamp (~2552 -> [1914, 3191]) and below the
    # clamp that today's huge workout would create (>2733), so it does not move the measured part.
    intakes = [DailyIntake(day=d, kcal=2100.0) for d in days]
    weights = [WeightEntry(day=d, weight_kg=79.0) for d in days]
    rest_day = targets_for(_athlete(None), TODAY, intakes=intakes, weights=weights)
    assert not rest_day.training_estimated
    assert rest_day.targets.maintenance_kcal == 2100
    assert rest_day.reasons == (TargetReason(TargetNote.MEASURED_MAINTENANCE),)

    huge_session = _session(180, kcal=2000)
    result = targets_for(
        _athlete(None), TODAY, sessions=[huge_session], intakes=intakes, weights=weights
    )
    assert not result.training_estimated
    extra = round(workout_kcal(huge_session, 79)[0] * WATCH_ENERGY_DISCOUNT)
    assert result.targets.maintenance_kcal == 2100 + extra
    assert result.reasons == (
        TargetReason(TrainingNote.LOGGED, extra, 180),
        TargetReason(TargetNote.MEASURED_MAINTENANCE),
    )


def test_adaptive_maintenance_falls_back_when_coverage_or_days_are_insufficient() -> None:
    days = [TODAY - timedelta(days=n) for n in range(1, 14)]  # only 13 completed days
    intakes = [DailyIntake(day=d, kcal=2900.0) for d in days]
    weights = [WeightEntry(day=d, weight_kg=79.0) for d in days]
    result = targets_for(_athlete(None), TODAY, intakes=intakes, weights=weights)
    assert result.training_estimated
    assert result.reasons[0].code is TrainingNote.PLANNED
    assert TargetReason(TargetNote.MEASURED_MAINTENANCE) not in result.reasons


def test_a_measured_maintenance_below_the_formula_never_plans_a_loss_above_the_cap() -> None:
    """110 kg, standing work: the least maintenance the engine accepts (-25%) with the default
    loss would be 1.4% a week below the formula; the target stops at 1%."""
    athlete = _athlete(
        GoalType.LOSE_WEIGHT, weight_kg=110, daily_movement=DailyMovement.MOSTLY_ON_FEET
    )
    days = [TODAY - timedelta(days=n) for n in range(1, 29)]
    intakes = [DailyIntake(day=d, kcal=2900.0) for d in days]
    weights = [WeightEntry(day=d, weight_kg=110.0) for d in days]
    keep = targets_for(replace(athlete, primary_goal=None), TODAY).targets.kcal
    result = targets_for(athlete, TODAY, intakes=intakes, weights=weights)
    assert keep - result.targets.kcal == pytest.approx(110 * 0.01 * 7700 / 7, abs=1)
    assert TargetReason(TargetNote.RATE_CAPPED) in result.reasons


def test_days_eaten_exactly_as_the_shown_safe_minimum_count_as_complete() -> None:
    small = _athlete(None)
    days = [TODAY - timedelta(days=n) for n in range(1, 29)]
    shown = 1792  # resting energy is 1,792.5
    intakes = [DailyIntake(day=d, kcal=shown) for d in days]
    weights = [WeightEntry(day=d, weight_kg=81 - 0.07 * (28 - n)) for n, d in enumerate(days)]
    result = targets_for(small, TODAY, intakes=intakes, weights=weights)
    assert TargetReason(TargetNote.MEASURED_MAINTENANCE) in result.reasons


@pytest.mark.parametrize(("days_a_week", "minutes"), [(5, 60), (3, 60), (3, 90), (2, 120)])
def test_a_usual_week_adds_nothing_to_the_measured_maintenance(
    days_a_week: int, minutes: int
) -> None:
    athlete = _athlete(None, available_days_per_week=days_a_week, minutes_per_session=minutes)
    days = [TODAY - timedelta(days=n) for n in range(1, 29)]
    intakes = [DailyIntake(day=d, kcal=2600.0) for d in days]
    weights = [WeightEntry(day=d, weight_kg=79.0) for d in days]
    usual = [_session(minutes, days_ago=n) for n in range(1, 29) if n % 7 < days_a_week]
    today = [*usual, _session(minutes)]
    result = targets_for(athlete, TODAY, today, intakes=intakes, weights=weights)
    assert result.targets.maintenance_kcal == 2600


def test_nothing_is_taken_off_for_weight_loss_during_a_pregnancy() -> None:
    wants_loss = _athlete(GoalType.LOSE_WEIGHT, sex=Sex.FEMALE)
    pregnant = replace(wants_loss, pregnancy_or_birth=True)
    targets = targets_for(pregnant, TODAY)
    assert targets.goal is EnergyGoal.MAINTAIN
    assert targets.targets.kcal == targets.targets.maintenance_kcal
    assert targets.reasons[-1] == TargetReason(HealthNote.NO_WEIGHT_LOSS)
    assert targets_for(wants_loss, TODAY).goal is EnergyGoal.LOSE


def test_maintenance_is_not_measured_from_the_weight_during_a_pregnancy() -> None:
    """A growing weight looks like too much food: measured, it would lower the target."""
    days = [TODAY - timedelta(days=n) for n in range(28, 0, -1)]
    intakes = [DailyIntake(day=d, kcal=2300) for d in days]
    weights = [WeightEntry(day=d, weight_kg=70 + n * 0.06) for n, d in enumerate(days)]
    athlete = _athlete(GoalType.GENERAL_FITNESS, sex=Sex.FEMALE, weight_kg=70, height_cm=170)
    measured = targets_for(athlete, TODAY, intakes=intakes, weights=weights)
    pregnant = replace(athlete, pregnancy_or_birth=True)
    formula = targets_for(pregnant, TODAY, intakes=intakes, weights=weights)
    assert TargetReason(TargetNote.MEASURED_MAINTENANCE) in measured.reasons
    assert TargetReason(TargetNote.MEASURED_MAINTENANCE) not in formula.reasons
    assert formula.targets.kcal == targets_for(athlete, TODAY).targets.kcal > measured.targets.kcal
