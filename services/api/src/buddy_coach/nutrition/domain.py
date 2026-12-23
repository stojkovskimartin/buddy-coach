"""Turns an athlete's profile, main goal and workouts into today's targets with the nutrition
engine. The rule for training energy is ADR-0023."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from enum import StrEnum

from buddy_coach.profile.domain import AthleteSnapshot, GoalType, age_on
from buddy_coach.science.nutrition import (
    MAX_TRAINING_KCAL,
    WATCH_ENERGY_DISCOUNT,
    BodyData,
    EnergyGoal,
    Lifestyle,
    NutritionTargets,
    Sex,
    TargetNote,
    daily_targets,
)
from buddy_coach.workouts.domain import (
    ACTIVE_KCAL_SOURCES,
    ActivityType,
    TrainingSession,
    WorkoutSource,
)

GOAL_TO_ENERGY: dict[GoalType | None, EnergyGoal] = {
    GoalType.LOSE_WEIGHT: EnergyGoal.LOSE,
    GoalType.GAIN_WEIGHT: EnergyGoal.GAIN,
}
"""Weight goals change intake; every other goal (and no goal) eats at maintenance."""

DEFAULT_LIFESTYLE = Lifestyle.LIGHT
"""Until the profile asks about daily movement, assume light activity outside training."""

TRAINING_MET = 6.0
"""Average intensity assumed for planned sessions (moderate running, cycling, gym: about 5-8 MET).

Net of rest: (MET - 1) x 3.5 ml O2/kg/min x 5 kcal/l. Deliberately moderate, so a weight-loss
deficit is never built on training energy that was left out.
"""

MAX_TRAINING_MINUTES_PER_DAY = 180
"""Available time is not training done: very large values are capped for the estimate."""

ACTIVITY_MET: dict[ActivityType, float] = {
    ActivityType.RUNNING: 9.3,  # 6-6.3 mph
    ActivityType.TRAIL_RUNNING: 9.3,  # cross country
    ActivityType.CYCLING: 7.0,  # general
    ActivityType.INDOOR_CYCLING: 6.8,  # stationary, general
    ActivityType.SWIMMING: 5.8,  # laps, freestyle, slow, recreational
    ActivityType.HIKING: 6.0,  # cross country
    ActivityType.CROSS_COUNTRY_SKIING: 8.5,  # moderate speed and effort
    ActivityType.ROWING: 5.0,  # ergometer, moderate effort
    ActivityType.STRENGTH: 3.5,  # multiple exercises, 8-15 reps
    ActivityType.HIIT: 7.0,  # moderate effort
    ActivityType.CLIMBING: 5.8,  # low to moderate difficulty
    ActivityType.YOGA: 2.3,  # general
    ActivityType.TEAM_SPORT: 7.0,  # soccer, casual
    # Our own assumption: the Compendium's 6.3 is for time spent skiing only, a recorded ski day
    # is mostly lifts and breaks.
    ActivityType.ALPINE_SKIING: 3.0,
}
"""Average intensity (MET, rest included) of a workout without usable calories, from the 2024
Adult Compendium of Physical Activities. Anything else counts like a planned session."""

DAILY_MOVEMENT = frozenset({ActivityType.WALKING})
"""Already in the lifestyle factor (daily movement), so never added as training."""

MAX_DEVICE_RATIO = 2.0
"""A source's calories count up to this many times our own estimate; more is implausible."""

NEARLY_AS_LONG = 0.75
"""Share of a length that still counts as all of it: 50 of 60 planned minutes are a session done,
and a typed-in 45 min and a recorded 55 min can be the same run."""

PLAN_WINDOW_DAYS = 7
"""The planned week: today and the six days before."""


class TrainingNote(StrEnum):
    """Where the training energy in the targets comes from, as codes with numbers."""

    PLANNED = "training_planned"
    PLAN_DONE = "training_plan_done"
    LOGGED = "training_logged"
    BELOW_PLAN = "training_below_plan"
    WALKING_INCLUDED = "walking_included"
    SAME_WORKOUT = "same_workout"
    WORKOUT_KCAL_CAPPED = "workout_kcal_capped"


@dataclass(frozen=True, slots=True)
class Reason:
    """One reason behind the targets; ``kcal`` is what the targets really include."""

    code: TrainingNote | TargetNote
    kcal: int | None = None
    minutes: int | None = None


@dataclass(frozen=True, slots=True)
class TodayTargets:
    """Today's targets, whether their training energy is only planned, and the reasons."""

    goal: EnergyGoal
    targets: NutritionTargets
    training_estimated: bool
    reasons: tuple[Reason, ...]


def energy_goal(goal: GoalType | None) -> EnergyGoal:
    """The direction of body-mass change a goal implies."""
    return GOAL_TO_ENERGY.get(goal, EnergyGoal.MAINTAIN)


def _kcal_per_min(met: float, weight_kg: float) -> float:
    return met * 3.5 * weight_kg * 5 / 1000


def training_minutes_per_day(days_per_week: int, minutes_per_session: int) -> float:
    """Average daily training minutes from the available time, capped."""
    return min(days_per_week * minutes_per_session / 7, MAX_TRAINING_MINUTES_PER_DAY)


def estimated_training_kcal(
    weight_kg: float, days_per_week: int, minutes_per_session: int
) -> float:
    """Average daily training energy (net of rest) from the athlete's available time."""
    minutes_per_day = training_minutes_per_day(days_per_week, minutes_per_session)
    return minutes_per_day * _kcal_per_min(TRAINING_MET - 1, weight_kg)


def workout_kcal(session: TrainingSession, weight_kg: float) -> tuple[float, bool]:
    """Energy of a workout net of rest, and whether its source's calories were cut.

    The source's calories (less rest, unless it reports active energy only) up to twice our own
    estimate from activity, minutes and weight; without usable calories, that estimate."""
    met = ACTIVITY_MET.get(session.activity, TRAINING_MET)
    own = session.duration_min * _kcal_per_min(met - 1, weight_kg)
    if session.kcal is None:
        return own, False
    rest = (
        0.0
        if session.source in ACTIVE_KCAL_SOURCES
        else session.duration_min * _kcal_per_min(1, weight_kg)
    )
    reported = session.kcal - rest
    if reported <= 0:
        return own, False
    ceiling = own * MAX_DEVICE_RATIO
    return min(reported, ceiling), reported > ceiling


def same_workout(a: TrainingSession, b: TrainingSession) -> bool:
    """Whether two entries are one workout recorded twice: they overlap for more than half of the
    shorter one, or one was typed in (its time is often only roughly right) and the other came
    from a device, on the same day, with the same activity and nearly the same length."""
    shorter, longer = sorted((a.duration_min, b.duration_min))
    start = max(a.started_at, b.started_at)
    end = min(
        a.started_at + timedelta(minutes=a.duration_min),
        b.started_at + timedelta(minutes=b.duration_min),
    )
    if (end - start).total_seconds() / 60 > shorter / 2:
        return True
    one_typed_in = (a.source is WorkoutSource.MANUAL) != (b.source is WorkoutSource.MANUAL)
    return (
        one_typed_in
        and a.day == b.day
        and a.activity is b.activity
        and shorter >= NEARLY_AS_LONG * longer
    )


def count_once(sessions: Sequence[TrainingSession]) -> list[TrainingSession]:
    """The workouts without second recordings: a device's entry is kept over a typed-in one, one
    with calories over one without, then the longer one."""
    ranked = sorted(
        sessions,
        key=lambda s: (
            s.source is WorkoutSource.MANUAL,
            not s.kcal,
            -s.duration_min,
            s.started_at,
            s.kcal or 0.0,
        ),
    )
    kept: list[TrainingSession] = []
    for session in ranked:
        if not any(same_workout(session, other) for other in kept):
            kept.append(session)
    return kept


def _training(
    athlete: AthleteSnapshot, today: date, sessions: Sequence[TrainingSession]
) -> tuple[float, bool, list[Reason]]:
    """Today's training energy (net of rest), whether it is only planned, and why."""
    training = [s for s in sessions if s.activity not in DAILY_MOVEMENT]
    counted = count_once(training)
    minutes: dict[date, float] = {}
    for s in counted:
        minutes[s.day] = minutes.get(s.day, 0.0) + s.duration_min
    window = {today - timedelta(days=n) for n in range(1, PLAN_WINDOW_DAYS)}
    session_done = athlete.minutes_per_session * NEARLY_AS_LONG
    days_done = sum(m >= session_done for day, m in minutes.items() if day in window)
    plan_done = days_done >= athlete.available_days_per_week
    planned = (
        0.0
        if plan_done
        else estimated_training_kcal(
            athlete.weight_kg, athlete.available_days_per_week, athlete.minutes_per_session
        )
    )

    todays = [s for s in counted if s.day == today]
    energies = [workout_kcal(s, athlete.weight_kg) for s in todays]
    logged = min(sum(kcal for kcal, _ in energies), MAX_TRAINING_KCAL)
    minutes_today = minutes.get(today, 0.0)
    estimated = not todays or (minutes_today < session_done and logged < planned)
    training_kcal = planned if estimated else logged

    in_targets = round(training_kcal * WATCH_ENERGY_DISCOUNT)
    if not estimated:
        first = Reason(TrainingNote.LOGGED, kcal=in_targets, minutes=round(minutes_today))
    elif todays:
        first = Reason(TrainingNote.BELOW_PLAN, kcal=in_targets, minutes=round(minutes_today))
    elif plan_done:
        first = Reason(TrainingNote.PLAN_DONE)
    else:
        average = training_minutes_per_day(
            athlete.available_days_per_week, athlete.minutes_per_session
        )
        first = Reason(TrainingNote.PLANNED, kcal=in_targets, minutes=round(average))
    reasons = [first]
    if any(s.day == today and s.activity in DAILY_MOVEMENT for s in sessions):
        reasons.append(Reason(TrainingNote.WALKING_INCLUDED))
    if len(todays) < sum(s.day == today for s in training):
        reasons.append(Reason(TrainingNote.SAME_WORKOUT))
    if not estimated and any(capped for _, capped in energies):
        reasons.append(Reason(TrainingNote.WORKOUT_KCAL_CAPPED))
    return training_kcal, estimated, reasons


def targets_for(
    athlete: AthleteSnapshot, today: date, sessions: Sequence[TrainingSession] = ()
) -> TodayTargets:
    """Today's targets. ``sessions`` are the workouts of today and the six days before.

    Training energy is the workouts logged today once they make up a planned session or reach
    the planned estimate's energy; until then the estimate from the available time, or nothing
    when the planned number of training days is already done (ADR-0023)."""
    goal = energy_goal(athlete.primary_goal)
    body = BodyData(
        weight_kg=athlete.weight_kg,
        height_cm=athlete.height_cm,
        age_years=age_on(athlete.birth_year, today),
        sex=Sex(athlete.sex.value),
    )
    training_kcal, estimated, training_reasons = _training(athlete, today, sessions)
    targets = daily_targets(body, DEFAULT_LIFESTYLE, goal, training_kcal=training_kcal)
    return TodayTargets(
        goal=goal,
        targets=targets,
        training_estimated=estimated,
        reasons=(*training_reasons, *(Reason(note) for note in targets.reasons)),
    )
