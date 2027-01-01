"""Rules for workouts and training load, free of frameworks.

Every workout gets one load in session-RPE units (minutes x effort 1-10), whatever its source, so
a run from Garmin, a ride from Strava and a gym session typed in by hand add up on one scale.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from enum import StrEnum
from typing import Protocol

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.science.training import (
    DEFAULT_REST_HR,
    FitnessState,
    RampCheck,
    acute_chronic_ratio,
    check_weekly_ramp,
    fitness_series,
    max_hr_tanaka,
    rpe_from_heart_rate,
    srpe_load,
)


class WorkoutSource(StrEnum):
    """Where a workout came from. Phone hubs collect most watches and apps."""

    MANUAL = "manual"
    FIT_FILE = "fit_file"
    APPLE_HEALTH = "apple_health"  # iPhone: Apple Watch, Garmin, WHOOP, Oura, ...
    HEALTH_CONNECT = "health_connect"  # Android: Fitbit, Samsung, Xiaomi/Zepp, Garmin, ...
    GARMIN = "garmin"
    FITBIT = "fitbit"
    WHOOP = "whoop"
    POLAR = "polar"
    SUUNTO = "suunto"
    COROS = "coros"
    HUAWEI = "huawei"
    XIAOMI = "xiaomi"
    STRAVA = "strava"


class ActivityType(StrEnum):
    """Activity of a workout (devices' many types are mapped onto these)."""

    RUNNING = "running"
    TRAIL_RUNNING = "trail_running"
    CYCLING = "cycling"
    INDOOR_CYCLING = "indoor_cycling"
    SWIMMING = "swimming"
    WALKING = "walking"
    HIKING = "hiking"
    SKI_TOURING = "ski_touring"
    CROSS_COUNTRY_SKIING = "cross_country_skiing"
    ALPINE_SKIING = "alpine_skiing"
    ROWING = "rowing"
    STRENGTH = "strength"
    HIIT = "hiit"
    CLIMBING = "climbing"
    YOGA = "yoga"
    TEAM_SPORT = "team_sport"
    OTHER = "other"


class LoadSource(StrEnum):
    """How a workout's effort was known: the athlete's own rating beats any estimate."""

    RPE = "rpe"
    HEART_RATE = "heart_rate"
    TYPICAL = "typical"


class RpeSource(StrEnum):
    """Who supplied a workout's RPE rating."""

    ATHLETE = "athlete"
    DEVICE = "device"


ACTIVE_KCAL_SOURCES = frozenset({WorkoutSource.APPLE_HEALTH, WorkoutSource.HEALTH_CONNECT})
"""Sources whose calories are documented as active energy, without resting energy. Any other
source is taken to include rest (ADR-0023)."""


class WorkoutLike(Protocol):
    """Fields needed to recognise two recordings of one workout."""

    @property
    def source(self) -> WorkoutSource: ...
    @property
    def activity(self) -> ActivityType: ...
    @property
    def day(self) -> date: ...
    @property
    def started_at(self) -> datetime: ...
    @property
    def duration_min(self) -> float: ...
    @property
    def kcal(self) -> float | None: ...


NEARLY_AS_LONG = 0.75
"""Share of a length that still counts as all of it: 50 of 60 planned minutes are a session done,
and a typed-in 45 min and a recorded 55 min can be the same run."""

SIMILAR_ACTIVITIES: tuple[frozenset[ActivityType], ...] = (
    frozenset({ActivityType.RUNNING, ActivityType.TRAIL_RUNNING}),
    frozenset({ActivityType.TRAIL_RUNNING, ActivityType.HIKING}),
    frozenset({ActivityType.CYCLING, ActivityType.INDOOR_CYCLING}),
    frozenset({ActivityType.STRENGTH, ActivityType.HIIT}),
)
"""Activities a device and an athlete may name differently for the same workout."""

_LOAD_RANK: dict[LoadSource, int] = {
    LoadSource.RPE: 3,
    LoadSource.HEART_RATE: 2,
    LoadSource.TYPICAL: 1,
}


def _typed_in(session: WorkoutLike) -> bool:
    return session.source is WorkoutSource.MANUAL


def _clearly_longer(a: WorkoutLike, b: WorkoutLike) -> bool:
    return b.duration_min < NEARLY_AS_LONG * a.duration_min


def _load_rank(session: WorkoutLike) -> int:
    source = getattr(session, "load_source", None)
    return _LOAD_RANK[source] if isinstance(source, LoadSource) else 0


def same_workout(a: WorkoutLike, b: WorkoutLike) -> bool:
    """Whether two entries are one workout recorded twice.

    Two typed-in entries never are: the form starts at "now", so workouts typed in one after the
    other overlap. Two device entries are when they overlap for more than half of the shorter one.
    A typed-in and a device entry need a matching activity too, and are also one workout without
    an overlap (a typed-in time is often late) on the same day with nearly the same length."""
    if _typed_in(a) and _typed_in(b):
        return False
    start = max(a.started_at, b.started_at)
    end = min(
        a.started_at + timedelta(minutes=a.duration_min),
        b.started_at + timedelta(minutes=b.duration_min),
    )
    shorter = min(a.duration_min, b.duration_min)
    overlap = (end - start).total_seconds() / 60 > shorter / 2
    if not _typed_in(a) and not _typed_in(b):
        return overlap
    pair = {a.activity, b.activity}
    similar = len(pair) == 1 or any(pair <= group for group in SIMILAR_ACTIVITIES)
    if overlap:
        return similar or ActivityType.OTHER in pair  # a device that did not know the activity
    return similar and a.day == b.day and not _clearly_longer(a, b) and not _clearly_longer(b, a)


def _index_by_day[W: WorkoutLike](sessions: Sequence[W]) -> dict[date, list[W]]:
    by_day: dict[date, list[W]] = defaultdict(list)
    for session in sessions:
        by_day[session.day].append(session)
    return by_day


def _nearby[W: WorkoutLike](by_day: dict[date, list[W]], day: date) -> list[W]:
    found: list[W] = []
    for offset in (-1, 0, 1):
        found.extend(by_day.get(day + timedelta(days=offset), ()))
    return found


def _recorded_once[W: WorkoutLike](devices: Sequence[W], *, prefer_load: bool) -> list[W]:
    """Device entries without second recordings. One clearly longer than all its copies (its
    fragments) is kept; else one with higher load fidelity (when ``prefer_load``), calories, then
    the longer one."""
    left = sorted(devices, key=lambda s: (-s.duration_min, s.started_at, s.kcal or 0.0))
    by_day = _index_by_day(left)
    removed: set[int] = set()
    for session in left:
        if id(session) in removed:
            continue
        copies = [
            o
            for o in _nearby(by_day, session.day)
            if o is not session and id(o) not in removed and same_workout(o, session)
        ]
        if copies and all(_clearly_longer(session, o) for o in copies):
            removed.update(id(o) for o in copies)
    remaining = [s for s in left if id(s) not in removed]
    order = (
        sorted(remaining, key=lambda s: (-_load_rank(s), not s.kcal))
        if prefer_load
        else sorted(remaining, key=lambda s: not s.kcal)
    )
    kept: list[W] = []
    kept_by_day: dict[date, list[W]] = defaultdict(list)
    for session in order:
        if not any(same_workout(session, other) for other in _nearby(kept_by_day, session.day)):
            kept.append(session)
            kept_by_day[session.day].append(session)
    return kept


def count_once[W: WorkoutLike](sessions: Sequence[W], *, prefer_load: bool = False) -> list[W]:
    """The workouts without second recordings. A device's entry stands for one typed-in entry of
    the same workout; one clearly longer than the device's (a fragment) is kept instead. When
    ``prefer_load`` is true, a matched entry with higher ``LoadSource`` fidelity (RPE > HR >
    typical) is kept over one with lower fidelity."""
    counted = _recorded_once([s for s in sessions if not _typed_in(s)], prefer_load=prefer_load)
    unmatched_by_day = _index_by_day(counted)
    typed = [s for s in sessions if _typed_in(s)]
    for session in sorted(typed, key=lambda s: (-s.duration_min, s.started_at)):
        copies = [d for d in _nearby(unmatched_by_day, session.day) if same_workout(session, d)]
        recordings = [d for d in copies if not _clearly_longer(session, d)]
        if recordings:
            match = min(recordings, key=lambda d: abs(d.started_at - session.started_at))
            unmatched_by_day[match.day].remove(match)
            if prefer_load and _load_rank(session) > _load_rank(match):
                counted.remove(match)
                counted.append(session)
            continue
        for fragment in copies:
            unmatched_by_day[fragment.day].remove(fragment)
            counted.remove(fragment)
        counted.append(session)
    return counted


@dataclass(frozen=True, slots=True)
class TrainingSession:
    """What other modules need to know about a stored workout: no ids, feedback or heart rate."""

    source: WorkoutSource
    activity: ActivityType
    day: date
    started_at: datetime
    duration_min: float
    kcal: float | None


TYPICAL_RPE: dict[ActivityType, float] = {
    ActivityType.WALKING: 2,
    ActivityType.YOGA: 2,
    ActivityType.ALPINE_SKIING: 3,
    ActivityType.HIKING: 4,
    ActivityType.INDOOR_CYCLING: 5,
    ActivityType.STRENGTH: 5,
    ActivityType.CLIMBING: 5,
    ActivityType.TEAM_SPORT: 6,
    ActivityType.HIIT: 7,
}
"""Effort assumed when neither an RPE nor heart rate is known; anything else counts as 4."""
DEFAULT_TYPICAL_RPE = 4.0

HEART_RATE_ACTIVITIES = frozenset(
    {
        ActivityType.RUNNING,
        ActivityType.TRAIL_RUNNING,
        ActivityType.CYCLING,
        ActivityType.INDOOR_CYCLING,
        ActivityType.ROWING,
        ActivityType.CROSS_COUNTRY_SKIING,
        ActivityType.SKI_TOURING,
        ActivityType.HIKING,
        ActivityType.WALKING,
        ActivityType.SWIMMING,
    }
)
"""Steady endurance work, where average heart rate reflects effort. In strength, HIIT,
climbing or team sports the work is intermittent and average HR under-reports it."""

SWIM_MAX_HR_OFFSET = 10.0
"""Maximal heart rate in water is about 10-15 bpm lower than on land."""

LOW_INTENSITY_ACTIVITIES = frozenset(
    {ActivityType.WALKING, ActivityType.ALPINE_SKIING, ActivityType.YOGA}
)
"""Long but easy activities: shown and stored, but left out of the training-load summary, so a
ski weekend or a long walk never makes the weekly ramp look 'too steep'."""

MAX_IMPORT_BATCH = 500
MAX_RANGE_DAYS = 366
HISTORY_DAYS_FOR_FITNESS = 120
"""Fitness (42-day average) needs history before the window shown, or it starts at zero."""


@dataclass(frozen=True, slots=True)
class SessionLoad:
    """A workout's load and the effort it was computed from."""

    load: float
    rpe: float
    source: LoadSource


def session_load(
    activity: ActivityType,
    duration_min: float,
    *,
    rpe: float | None,
    avg_hr: float | None,
    age_years: int | None,
    rest_hr: float | None = None,
    max_hr: float | None = None,
) -> SessionLoad:
    """Load of one session: the athlete's RPE, else heart rate, else the typical effort."""
    if rpe is not None:
        effort, source = rpe, LoadSource.RPE
    elif avg_hr is not None and age_years is not None and activity in HEART_RATE_ACTIVITIES:
        predicted = max_hr_tanaka(age_years)
        if activity is ActivityType.SWIMMING:
            predicted -= SWIM_MAX_HR_OFFSET
        # A maximum the athlete actually reached beats the age formula.
        ceiling = max(predicted, max_hr or 0.0)
        effective_rest = rest_hr if rest_hr is not None and rest_hr < ceiling else DEFAULT_REST_HR
        effort = rpe_from_heart_rate(avg_hr, effective_rest, ceiling)
        source = LoadSource.HEART_RATE
    else:
        effort, source = TYPICAL_RPE.get(activity, DEFAULT_TYPICAL_RPE), LoadSource.TYPICAL
    return SessionLoad(
        load=round(srpe_load(duration_min, effort), 1), rpe=round(effort, 1), source=source
    )


def validate_range(start: date, end: date) -> None:
    """History queries are bounded."""
    if end < start:
        raise ValidationFailedError(f"The range ends ({end}) before it starts ({start}).")
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise ValidationFailedError(f"At most {MAX_RANGE_DAYS} days per request.")


@dataclass(frozen=True, slots=True)
class LoadSummary:
    """Fitness, fatigue and form per day, today's ratio and the weekly ramp check."""

    days: list[FitnessState]
    acute_chronic_ratio: float | None
    last_week_load: float
    this_week_load: float
    ramp: RampCheck


def load_summary(
    daily_loads: dict[date, float],
    today: date,
    days: int,
    experience: str,
    *,
    safe_start: bool = False,
) -> LoadSummary:
    """Summary of the last ``days`` days, with enough history before them for fitness."""
    start = today - timedelta(days=days - 1)
    series = fitness_series(daily_loads, start - timedelta(days=HISTORY_DAYS_FOR_FITNESS), today)
    shown = [s for s in series if s.day >= start]
    this_week = sum(daily_loads.get(today - timedelta(days=n), 0.0) for n in range(7))
    last_week = sum(daily_loads.get(today - timedelta(days=n), 0.0) for n in range(7, 14))
    return LoadSummary(
        days=shown,
        acute_chronic_ratio=acute_chronic_ratio(series[-1]),
        last_week_load=round(last_week, 1),
        this_week_load=round(this_week, 1),
        ramp=check_weekly_ramp(last_week, this_week, experience, safe_start=safe_start),
    )
