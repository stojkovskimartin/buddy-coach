"""Turns an athlete's profile, main goal and workouts into today's targets with the nutrition
engine. The rule for training energy is ADR-0023, for daily movement ADR-0027."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from enum import StrEnum

from buddy_coach.profile.domain import AthleteSnapshot, DailyMovement, GoalType, age_on
from buddy_coach.science.nutrition import (
    MAX_TRAINING_KCAL,
    PLAUSIBLE_TDEE_RANGE,
    WATCH_ENERGY_DISCOUNT,
    BodyData,
    DailyIntake,
    EnergyGoal,
    Lifestyle,
    NutritionTargets,
    Sex,
    TargetNote,
    WeightEntry,
    adaptive_maintenance_kcal,
    daily_targets,
    maintenance_kcal,
    safe_minimum_kcal,
)
from buddy_coach.workouts.domain import (
    ACTIVE_KCAL_SOURCES,
    NEARLY_AS_LONG,
    SIMILAR_ACTIVITIES,
    ActivityType,
    TrainingSession,
    count_once,
    same_workout,
)

__all__ = ["NEARLY_AS_LONG", "SIMILAR_ACTIVITIES", "count_once", "same_workout"]

GOAL_TO_ENERGY: dict[GoalType | None, EnergyGoal] = {
    GoalType.LOSE_WEIGHT: EnergyGoal.LOSE,
    GoalType.GAIN_WEIGHT: EnergyGoal.GAIN,
}
"""Weight goals change intake; every other goal (and no goal) eats at maintenance."""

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

MIN_DEVICE_RATIO = 0.25
"""A source's calories below this share of our own estimate are unusable (a sensor that lost
contact, a broken export). Our own assumption, not from a source."""

PLAN_WINDOW_DAYS = 7
"""The planned week: today and the six days before."""

ADAPTIVE_WINDOW_DAYS = 28
"""Completed days before today considered for adaptive maintenance (needs >=14 logged days)."""


class TrainingNote(StrEnum):
    """Where the training energy in the targets comes from, as codes with numbers."""

    PLANNED = "training_planned"
    PLAN_DONE = "training_plan_done"
    LOGGED = "training_logged"
    BELOW_PLAN = "training_below_plan"
    WALKING_INCLUDED = "walking_included"
    SAME_WORKOUT = "same_workout"
    WORKOUT_KCAL_CAPPED = "workout_kcal_capped"


class MovementNote(StrEnum):
    """The daily movement outside training in the targets: the athlete's choice, or assumed."""

    ASSUMED = "movement_assumed"
    MOSTLY_SITTING = "movement_mostly_sitting"
    PARTLY_ON_FEET = "movement_partly_on_feet"
    MOSTLY_ON_FEET = "movement_mostly_on_feet"
    PHYSICAL_WORK = "movement_physical_work"


class HealthNote(StrEnum):
    """What the health check changes in the targets. Never sent to the AI provider (ADR-0035)."""

    NO_WEIGHT_LOSS = "no_weight_loss_now"


@dataclass(frozen=True, slots=True)
class TargetReason:
    """One reason behind the targets as a code with its numbers; the apps hold the wording.

    ``kcal`` is the training energy the target includes, after the 75% and the daily maximum.
    ``minutes`` are the planned minutes a day on average, or the minutes logged today."""

    code: TrainingNote | MovementNote | TargetNote | HealthNote
    kcal: int | None = None
    minutes: int | None = None


@dataclass(frozen=True, slots=True)
class TodayTargets:
    """Today's targets, whether their training energy is only planned, and the reasons."""

    goal: EnergyGoal
    targets: NutritionTargets
    training_estimated: bool
    reasons: tuple[TargetReason, ...]


def energy_goal(goal: GoalType | None) -> EnergyGoal:
    """The direction of body-mass change a goal implies."""
    return GOAL_TO_ENERGY.get(goal, EnergyGoal.MAINTAIN)


def daily_movement(choice: DailyMovement | None) -> tuple[Lifestyle, MovementNote]:
    """The engine's factor and the reason for the athlete's daily movement (None: not answered)."""
    if choice is None:
        return Lifestyle.UNKNOWN, MovementNote.ASSUMED
    return Lifestyle(choice.value), MovementNote(f"movement_{choice.value}")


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
    estimate from activity, minutes and weight; without calories, or with less than a quarter of
    that estimate, the estimate. For an activity without a MET value of its own ("other") the
    estimate is a guess, so any calories above rest are used."""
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
    usable_from = own * MIN_DEVICE_RATIO if session.activity in ACTIVITY_MET else 0.0
    if reported <= usable_from:
        return own, False
    ceiling = own * MAX_DEVICE_RATIO
    return min(reported, ceiling), reported > ceiling


def _training(
    athlete: AthleteSnapshot, today: date, sessions: Sequence[TrainingSession]
) -> tuple[float, bool, list[TargetReason]]:
    """Today's training energy (net of rest), whether it is only planned, and why (the first
    reason names the energy and gets its kcal in ``targets_for``)."""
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
    minutes_today = round(minutes.get(today, 0.0))
    estimated = not todays or logged < planned
    if not estimated:
        first = TargetReason(TrainingNote.LOGGED, minutes=minutes_today)
    elif todays:
        first = TargetReason(TrainingNote.BELOW_PLAN, minutes=minutes_today)
    elif plan_done:
        first = TargetReason(TrainingNote.PLAN_DONE)
    else:
        average = training_minutes_per_day(
            athlete.available_days_per_week, athlete.minutes_per_session
        )
        first = TargetReason(TrainingNote.PLANNED, minutes=round(average))
    reasons = [first]
    if any(s.day == today and s.activity in DAILY_MOVEMENT for s in sessions):
        reasons.append(TargetReason(TrainingNote.WALKING_INCLUDED))
    if len(todays) < sum(s.day == today for s in training):
        reasons.append(TargetReason(TrainingNote.SAME_WORKOUT))
    if not estimated and any(capped for _, capped in energies):
        reasons.append(TargetReason(TrainingNote.WORKOUT_KCAL_CAPPED))
    return max(planned, logged), estimated, reasons


def _beyond_usual_kcal(
    athlete: AthleteSnapshot,
    today: date,
    sessions: Sequence[TrainingSession],
    weights: Sequence[WeightEntry],
) -> float:
    """Today's logged training energy above that of a usual training day in the measured days,
    which the measured maintenance already contains (ADR-0023). Never negative."""
    first, last = min(w.day for w in weights), max(w.day for w in weights)
    logged = usual = 0.0
    training_days: set[date] = set()
    for s in count_once([s for s in sessions if s.activity not in DAILY_MOVEMENT]):
        if s.day == today:
            logged += workout_kcal(s, athlete.weight_kg)[0]
        elif first <= s.day <= last:
            usual += workout_kcal(s, athlete.weight_kg)[0]
            training_days.add(s.day)
    return max(min(logged, MAX_TRAINING_KCAL) - usual / max(len(training_days), 1), 0.0)


def targets_for(
    athlete: AthleteSnapshot,
    today: date,
    sessions: Sequence[TrainingSession] = (),
    intakes: Sequence[DailyIntake] = (),
    weights: Sequence[WeightEntry] = (),
) -> TodayTargets:
    """Today's targets. ``sessions`` are the workouts of today and the ``ADAPTIVE_WINDOW_DAYS``
    before.

    When enough completed days of ``intakes`` and ``weights`` exist, measured (adaptive)
    maintenance replaces the formula estimate (clamped against the average planned maintenance,
    never today's single workout), and of today's workouts only what goes beyond the usual
    training is added. Days below the safe minimum are no complete days. Otherwise training
    energy is the larger of the workouts logged today and the planned estimate, which is nothing
    when the planned number of training days is already done (ADR-0023).

    During a pregnancy and in the months after a birth nothing is taken off for weight loss, and
    maintenance is not measured from the weight, whose change then says nothing about intake
    (ADR-0035)."""
    goal = energy_goal(athlete.primary_goal)
    health: tuple[TargetReason, ...] = ()
    if athlete.pregnancy_or_birth:
        goal = EnergyGoal.MAINTAIN if goal is EnergyGoal.LOSE else goal
        health = (TargetReason(HealthNote.NO_WEIGHT_LOSS),)
        intakes = ()
    body = BodyData(
        weight_kg=athlete.weight_kg,
        height_cm=athlete.height_cm,
        age_years=age_on(athlete.birth_year, today),
        sex=Sex(athlete.sex.value),
    )
    lifestyle, movement = daily_movement(athlete.daily_movement)
    avg_training = estimated_training_kcal(
        athlete.weight_kg, athlete.available_days_per_week, athlete.minutes_per_session
    )
    formula_avg = maintenance_kcal(body, lifestyle, avg_training)
    adaptive = adaptive_maintenance_kcal(
        intakes,
        weights,
        formula_estimate_kcal=formula_avg,
        complete_day_kcal=round(safe_minimum_kcal(body)),  # as the target shows it
    )
    training_kcal, estimated, (energy, *notes) = _training(athlete, today, sessions)
    if adaptive is not None:
        room = max(PLAUSIBLE_TDEE_RANGE[1] - adaptive, 0.0)
        beyond = _beyond_usual_kcal(athlete, today, sessions, weights)
        extra = min(beyond * WATCH_ENERGY_DISCOUNT, room)
        targets = daily_targets(
            body,
            lifestyle,
            goal,
            maintenance_override_kcal=adaptive + extra,
            formula_estimate_kcal=formula_avg,
        )
        reasons = [TargetReason(note) for note in targets.reasons]
        if extra > 0:
            logged = TargetReason(TrainingNote.LOGGED, round(extra), energy.minutes)
            reasons = [logged, *notes, *reasons]
        return TodayTargets(
            goal=goal, targets=targets, training_estimated=False, reasons=tuple(reasons)
        )
    # A very heavy athlete with physical work can reach the maximum without training.
    room = max(PLAUSIBLE_TDEE_RANGE[1] - maintenance_kcal(body, lifestyle, 0.0), 0.0)
    if energy.code is not TrainingNote.PLAN_DONE:
        included = min(training_kcal * WATCH_ENERGY_DISCOUNT, room)
        energy = replace(energy, kcal=round(included))
    targets = daily_targets(body, lifestyle, goal, training_kcal=training_kcal)
    return TodayTargets(
        goal=goal,
        targets=targets,
        training_estimated=estimated,
        reasons=(
            energy,
            *notes,
            TargetReason(movement),
            *(TargetReason(note) for note in targets.reasons),
            *health,
        ),
    )
