"""Pure periodised training plan generator and readiness/missed-session adapter.

Framework-free science module (ADR-0002): imports only stdlib and ``science.training``.
Hard ramp limits from ``check_weekly_ramp`` govern every progressive week; across a
scheduled recovery (deload) week, progression resumes against ``pre_deload_peak`` rather
than the lower deload load so multi-block beginner plans neither decline nor spike.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from enum import StrEnum

from buddy_coach.science.training import (
    DEFAULT_RESTART_FLOOR_SRPE,
    MAX_WEEKLY_INCREASE,
    RampCheck,
    RampVerdict,
    ReadinessLevel,
    check_weekly_ramp,
    srpe_load,
    weekly_increase,
)

WEEK = timedelta(days=7)
MAX_PLAN_WEEKS = 52
MIN_DAYS_PER_WEEK = 1
MAX_DAYS_PER_WEEK = 7
MIN_MINUTES_PER_SESSION = 10
MAX_MINUTES_PER_SESSION = 600
MAX_SESSION_MINUTES = 180
"""Cap individual generated sessions so valid high profile limits stay realistic."""
MAX_RECOVERY_MINUTES = 30
DELOAD_FACTOR = 0.75
TAPER_FACTOR_SINGLE = 0.60
TAPER_FACTOR_FIRST = 0.75
TAPER_FACTOR_SECOND = 0.55
HARD_KINDS = frozenset({"intervals", "tempo", "long"})
MAX_AMBER_RPE = 5.0
CYCLE_ANCHOR = date(2024, 1, 15)
"""The Monday the four-week cycle is counted from when there is no race to prepare for. Any Monday
would do; a fixed one gives a week the same phase whenever the plan is opened."""
RACE_RECOVERY_DAYS = 7
"""Days after a race without hard sessions. Our own assumption, for the coach's review."""


SAFE_START_MAX_MINUTES = 30
"""Longest session during a safe start: five of them make the 150 minutes a week that the WHO (2020)
recommends at least. The limit for one session is our own assumption, for expert review."""


class PlanGoal(StrEnum):
    """Mirrors ``profile.domain.GoalType`` without importing the profile module."""

    LOSE_WEIGHT = "lose_weight"
    GAIN_WEIGHT = "gain_weight"
    MAINTAIN_WEIGHT = "maintain_weight"
    RECOMPOSITION = "recomposition"
    ENDURANCE_EVENT = "endurance_event"
    MOUNTAIN_SPORT = "mountain_sport"
    STRENGTH = "strength"
    GENERAL_FITNESS = "general_fitness"


EVENT_GOALS = frozenset({PlanGoal.ENDURANCE_EVENT, PlanGoal.MOUNTAIN_SPORT})


class Phase(StrEnum):
    """Training block phase for a week."""

    BASE = "base"
    BUILD = "build"
    PEAK = "peak"
    TAPER = "taper"
    RECOVERY = "recovery"
    MAINTENANCE = "maintenance"


class SessionKind(StrEnum):
    """High-level type of one daily session."""

    EASY = "easy"
    TEMPO = "tempo"
    INTERVALS = "intervals"
    LONG = "long"
    STRENGTH = "strength"
    RECOVERY = "recovery"
    REST = "rest"


@dataclass(frozen=True, slots=True)
class PlanInput:
    """Inputs for ``week_plan``."""

    goal_type: PlanGoal
    experience: str
    available_days_per_week: int
    minutes_per_session: int
    goal_since: date
    """The day the goal was set; the block of a race goal starts in this week."""
    target_day: date | None = None
    races: frozenset[date] = frozenset()
    """Every race day known, also of achieved and replaced goals."""
    restart_floor: float = DEFAULT_RESTART_FLOOR_SRPE
    safe_start: bool = False
    """A point of the health check is open: only easy and recovery sessions of at most
    ``SAFE_START_MAX_MINUTES``, and ``SAFE_START_WEEKLY_INCREASE`` a week."""


@dataclass(frozen=True, slots=True)
class PlannedSession:
    """One day in a generated week. Rest days use ``duration_min=0`` and ``target_rpe=None``."""

    day: date
    kind: SessionKind
    duration_min: int
    target_rpe: float | None
    estimated_load: float


@dataclass(frozen=True, slots=True)
class PlannedWeek:
    """One 7-day block with its target load and the ramp check against its reference load."""

    week_index: int
    start_day: date
    phase: Phase
    target_load: float
    sessions: tuple[PlannedSession, ...]
    ramp: RampCheck


def _validate(inp: PlanInput) -> None:
    if not isinstance(inp.goal_type, PlanGoal):
        msg = f"unknown goal_type: {inp.goal_type}"
        raise ValueError(msg)
    if inp.experience not in MAX_WEEKLY_INCREASE:
        msg = f"unknown experience level: {inp.experience}"
        raise ValueError(msg)
    if not MIN_DAYS_PER_WEEK <= inp.available_days_per_week <= MAX_DAYS_PER_WEEK:
        msg = f"available_days_per_week must be between {MIN_DAYS_PER_WEEK} and {MAX_DAYS_PER_WEEK}"
        raise ValueError(msg)
    if not MIN_MINUTES_PER_SESSION <= inp.minutes_per_session <= MAX_MINUTES_PER_SESSION:
        msg = (
            f"minutes_per_session must be between "
            f"{MIN_MINUTES_PER_SESSION} and {MAX_MINUTES_PER_SESSION}"
        )
        raise ValueError(msg)
    if not math.isfinite(inp.restart_floor) or inp.restart_floor < 0:
        msg = "restart_floor must be a finite non-negative number"
        raise ValueError(msg)


CYCLE: tuple[Phase, ...] = (Phase.BASE, Phase.BUILD, Phase.BUILD, Phase.RECOVERY)
"""The four weeks repeated while there is no race to prepare for."""


def _race_phases(weeks_to_event: int) -> list[Phase]:
    """The phases of a block of ``weeks_to_event`` weeks that ends with a race."""
    if weeks_to_event == 1:
        return [Phase.TAPER]
    if weeks_to_event == 2:
        return [Phase.PEAK, Phase.TAPER]
    if weeks_to_event == 3:
        return [Phase.BUILD, Phase.PEAK, Phase.TAPER]
    if weeks_to_event == 4:
        return [Phase.BASE, Phase.BUILD, Phase.PEAK, Phase.TAPER]
    if weeks_to_event == 5:
        return [Phase.BASE, Phase.BASE, Phase.BUILD, Phase.PEAK, Phase.TAPER]

    taper_weeks = 2 if weeks_to_event >= 8 else 1
    peak_weeks = 2 if weeks_to_event >= 10 else 1
    main_weeks = weeks_to_event - taper_weeks - peak_weeks
    base_weeks = max(1, main_weeks // 2)
    build_weeks = main_weeks - base_weeks
    raw = [Phase.BASE] * base_weeks + [Phase.BUILD] * build_weeks
    # Insert a recovery week every 4th week without putting it right next to taper/peak end.
    for idx in range(3, len(raw) - 1, 4):
        raw[idx] = Phase.RECOVERY
    return [*raw, *([Phase.PEAK] * peak_weeks), *([Phase.TAPER] * taper_weeks)]


def _monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def phases_on(inp: PlanInput, week_start: date) -> tuple[tuple[Phase, ...], int]:
    """The block of phases that ``week_start`` (a Monday) belongs to, and its index in the block.

    Depends on the calendar only, so a week has the same phase whatever day it is looked at. A
    race goal (``EVENT_GOALS`` with a ``target_day``) has one block from the week the goal was set
    (at most ``MAX_PLAN_WEEKS``) to the race; everything else follows the four-week cycle. The last
    taper week is the one with most of the seven days before the race, so a race from Monday to
    Thursday gets its own short taper week after it. The week after any of the ``races`` is a
    recovery week, unless the taper for the next race has begun.
    """
    phases = CYCLE
    index = (week_start - CYCLE_ANCHOR).days // 7 % len(phases)
    target_day = inp.target_day
    if inp.goal_type in EVENT_GOALS and target_day is not None:
        race_week = _monday(target_day)
        last_taper = _monday(target_day - timedelta(days=4))
        earliest = last_taper - timedelta(weeks=MAX_PLAN_WEEKS - 1)
        start = min(max(_monday(inp.goal_since), earliest), last_taper)
        if start <= week_start <= race_week:
            weeks = (last_taper - start).days // 7 + 1
            phases = tuple(_race_phases(weeks))
            if race_week > last_taper:
                phases += (Phase.TAPER,)
            index = (week_start - start).days // 7
    after_race = any(0 < (week_start - r).days <= RACE_RECOVERY_DAYS for r in inp.races)
    if after_race and phases[index] is not Phase.TAPER:
        return (Phase.RECOVERY,), 0
    return phases, index


# Non-adjacent day indices (0 = start_day .. 6 = start_day + 6) for balanced spacing.
_DAY_SLOTS: dict[int, tuple[int, ...]] = {
    1: (0,),
    2: (0, 3),
    3: (0, 2, 4),
    4: (0, 2, 4, 6),
    5: (0, 1, 3, 4, 6),
    6: (0, 1, 2, 4, 5, 6),
    7: (0, 1, 2, 3, 4, 5, 6),
}

_BASE_RPE: dict[SessionKind, float] = {
    SessionKind.EASY: 4.0,
    SessionKind.TEMPO: 6.0,
    SessionKind.INTERVALS: 7.5,
    SessionKind.LONG: 5.0,
    SessionKind.STRENGTH: 6.0,
    SessionKind.RECOVERY: 2.5,
}


def _session_template(
    goal_type: PlanGoal, phase: Phase, experience: str, count: int
) -> list[SessionKind]:
    """Ordered session kinds for the active training days of a week."""
    is_beginner = experience == "beginner"
    if phase is Phase.RECOVERY:
        pool = (
            [SessionKind.EASY, SessionKind.STRENGTH, SessionKind.RECOVERY]
            if goal_type is PlanGoal.STRENGTH
            else [SessionKind.EASY, SessionKind.RECOVERY, SessionKind.EASY]
        )
    elif phase is Phase.TAPER:
        pool = [SessionKind.EASY, SessionKind.TEMPO, SessionKind.RECOVERY]
    elif goal_type is PlanGoal.STRENGTH:
        pool = [
            SessionKind.STRENGTH,
            SessionKind.EASY,
            SessionKind.STRENGTH,
            SessionKind.RECOVERY,
            SessionKind.STRENGTH,
            SessionKind.EASY,
            SessionKind.RECOVERY,
        ]
    elif phase is Phase.BASE:
        pool = [
            SessionKind.EASY,
            SessionKind.STRENGTH,
            SessionKind.LONG if not is_beginner else SessionKind.EASY,
            SessionKind.EASY,
            SessionKind.RECOVERY,
            SessionKind.EASY,
            SessionKind.RECOVERY,
        ]
    else:  # BUILD or PEAK
        second_hard = SessionKind.INTERVALS if phase is Phase.PEAK else SessionKind.TEMPO
        pool = [
            SessionKind.TEMPO,
            SessionKind.EASY,
            SessionKind.STRENGTH if not is_beginner else SessionKind.EASY,
            second_hard,
            SessionKind.EASY,
            SessionKind.LONG,
            SessionKind.RECOVERY,
        ]
    chosen = [pool[i % len(pool)] for i in range(count)]
    # Cap 7-day weeks with at least one recovery day and never place two hard days adjacent.
    if count == 7 and SessionKind.RECOVERY not in chosen:
        chosen[-1] = SessionKind.RECOVERY
    return _separate_hard_days(chosen)


def _separate_hard_days(kinds: list[SessionKind]) -> list[SessionKind]:
    """Ensure no two hard sessions sit adjacent (including Sunday -> Monday wrap-around)."""
    n = len(kinds)
    if n < 2:
        return kinds
    result = list(kinds)
    for i in range(n):
        prev = (i - 1) % n
        if result[i].value in HARD_KINDS and result[prev].value in HARD_KINDS:
            result[i] = SessionKind.EASY
    return result


def _safe_start_kinds(kinds: Sequence[SessionKind]) -> list[SessionKind]:
    """Nothing hard and no strength: the plan names no exercises, so it cannot spare one joint."""
    quiet = (SessionKind.EASY, SessionKind.RECOVERY)
    return [kind if kind in quiet else SessionKind.EASY for kind in kinds]


def _rest_day(day: date) -> PlannedSession:
    return PlannedSession(
        day=day, kind=SessionKind.REST, duration_min=0, target_rpe=None, estimated_load=0.0
    )


def _active_day(day: date, kind: SessionKind, duration_min: int, rpe: float) -> PlannedSession:
    return PlannedSession(
        day=day,
        kind=kind,
        duration_min=duration_min,
        target_rpe=rpe,
        estimated_load=round(srpe_load(duration_min, rpe), 1),
    )


def _build_week_sessions(
    week_start: date,
    kinds: list[SessionKind],
    slots: tuple[int, ...],
    base_minutes: int,
    target_cap: float,
    ramp_check: Callable[[float], RampCheck],
) -> tuple[PlannedSession, ...]:
    """Build 7 daily sessions scaled so total load never exceeds ``ramp_check``."""
    by_slot: dict[int, PlannedSession] = {}
    for slot, kind in zip(slots, kinds, strict=True):
        rpe = _BASE_RPE[kind]
        if kind is SessionKind.RECOVERY:
            dur = min(base_minutes, MAX_RECOVERY_MINUTES)
        elif kind is SessionKind.LONG:
            dur = min(MAX_SESSION_MINUTES, round(base_minutes * 1.25))
        else:
            dur = base_minutes
        dur = max(1, min(MAX_SESSION_MINUTES, dur))
        by_slot[slot] = _active_day(week_start + timedelta(days=slot), kind, dur, rpe)

    def total() -> float:
        return round(sum(s.estimated_load for s in by_slot.values()), 1)

    # First scale durations uniformly down toward target_cap while keeping integer minutes >= 10.
    cur = total()
    if cur > target_cap and cur > 0:
        scale = target_cap / cur
        for slot, s in list(by_slot.items()):
            new_dur = max(1, math.floor(s.duration_min * scale))
            by_slot[slot] = _active_day(s.day, s.kind, new_dur, s.target_rpe or 1.0)

    # Trim minute-by-minute (or drop to REST) if rounding or restart-floor caps still exceed OK.
    while by_slot and ramp_check(total()).verdict is RampVerdict.TOO_STEEP:
        candidates = sorted(
            by_slot.items(),
            key=lambda kv: (kv[1].kind is not SessionKind.RECOVERY, -kv[1].estimated_load),
        )
        slot, victim = candidates[0]
        if victim.duration_min <= MIN_MINUTES_PER_SESSION:
            del by_slot[slot]
        else:
            by_slot[slot] = _active_day(
                victim.day, victim.kind, victim.duration_min - 1, victim.target_rpe or 1.0
            )

    return tuple(
        by_slot[i] if i in by_slot else _rest_day(week_start + timedelta(days=i)) for i in range(7)
    )


def _taper_factor(phases: Sequence[Phase], index: int) -> float:
    if phases.count(Phase.TAPER) == 1:
        return TAPER_FACTOR_SINGLE
    first = Phase.TAPER not in phases[:index]
    return TAPER_FACTOR_FIRST if first else TAPER_FACTOR_SECOND


def _build_week(inp: PlanInput, week_start: date, ref_load: float) -> PlannedWeek:
    """The week with the phase of ``week_start``, bounded by ``check_weekly_ramp`` against
    ``ref_load`` (see ``week_plan``) and quiet around races."""
    _validate(inp)
    if not math.isfinite(ref_load) or ref_load < 0:
        msg = "the load compared with must be a finite non-negative number"
        raise ValueError(msg)
    phases, index = phases_on(inp, week_start)
    after_recovery = _phase_on(inp, week_start - WEEK) is Phase.RECOVERY
    phase = phases[index]
    slots = _DAY_SLOTS[inp.available_days_per_week]
    increase = weekly_increase(inp.experience, safe_start=inp.safe_start)
    ramp_base = max(ref_load, inp.restart_floor)
    # Floor to 0.1 so round(max_allowed, 1) never pushes actual load above the unrounded cap.
    safe_cap = math.floor(ramp_base * (1 + increase) * 10) / 10
    if phase is Phase.RECOVERY:
        target_cap = min(round(ramp_base * DELOAD_FACTOR, 1), safe_cap)
    elif phase is Phase.TAPER:
        target_cap = min(round(ramp_base * _taper_factor(phases, index), 1), safe_cap)
    else:
        # Progressive week: aim modestly upward inside the safe cap.
        step = 1.05 if after_recovery else (1.0 + increase)
        target_cap = min(math.floor(ramp_base * step * 10) / 10, safe_cap)
    kinds = _session_template(inp.goal_type, phase, inp.experience, len(slots))

    def ramp_check(load: float) -> RampCheck:
        return check_weekly_ramp(
            ref_load,
            load,
            inp.experience,
            restart_floor=inp.restart_floor,
            safe_start=inp.safe_start,
        )

    sessions = _build_week_sessions(
        week_start,
        _safe_start_kinds(kinds) if inp.safe_start else kinds,
        slots,
        min(
            inp.minutes_per_session,
            SAFE_START_MAX_MINUTES if inp.safe_start else MAX_SESSION_MINUTES,
        ),
        target_cap,
        ramp_check,
    )
    week_load = round(sum(s.estimated_load for s in sessions), 1)
    week = PlannedWeek(
        week_index=index,
        start_day=week_start,
        phase=phase,
        target_load=week_load,
        sessions=sessions,
        ramp=ramp_check(week_load),
    )
    return quiet_around_races(week, inp.races)


def _phase_on(inp: PlanInput, week_start: date) -> Phase:
    phases, index = phases_on(inp, week_start)
    return phases[index]


def week_plan(
    inp: PlanInput, week_start: date, trained_load: Callable[[date], float]
) -> PlannedWeek:
    """The plan of the week from ``week_start`` (a Monday).

    ``trained_load`` gives the load trained in the calendar week from a Monday, without races.
    The plan is compared with last week's. After a scheduled lighter week it is compared with the
    week before that one (``reference_load``), so multi-block plans neither decline (beginner
    1.10^3 * 0.75 < 1.0) nor spike dangerously.
    """
    last_week = week_start - WEEK
    ref_load = trained_load(last_week)
    lighter = _phase_on(inp, last_week)
    if lighter is Phase.RECOVERY or lighter is _phase_on(inp, week_start) is Phase.TAPER:
        before = trained_load(last_week - WEEK)
        planned = _build_week(inp, last_week, before).target_load
        ref_load = reference_load(ref_load, before, planned)
    return _build_week(inp, week_start, ref_load)


def reference_load(last_week_load: float, load_before: float, planned_last_week: float) -> float:
    """The load a week after a planned lighter one (recovery, first taper) is compared with.

    It is the load before the lighter week, but only as far as the
    lighter week was really trained: after an illness or a break the plan restarts from there.
    """
    done = min(last_week_load / planned_last_week, 1.0) if planned_last_week > 0 else 1.0
    return max(last_week_load, load_before * done)


def quiet_around_races(week: PlannedWeek, races: Collection[date]) -> PlannedWeek:
    """Rest on a race day; nothing hard on the day before it and in the days after it."""
    sessions = tuple(_near_race(s, races) for s in week.sessions)
    total = round(sum(s.estimated_load for s in sessions), 1)
    return replace(week, sessions=sessions, target_load=total)


def _near_race(session: PlannedSession, races: Collection[date]) -> PlannedSession:
    since = [(session.day - race).days for race in races]
    if 0 in since:
        return _rest_day(session.day)
    hard = session.kind.value in HARD_KINDS or session.kind is SessionKind.STRENGTH
    if hard and any(-1 <= n <= RACE_RECOVERY_DAYS for n in since):
        rpe = _BASE_RPE[SessionKind.RECOVERY]
        minutes = min(session.duration_min, MAX_RECOVERY_MINUTES)
        return _active_day(session.day, SessionKind.RECOVERY, minutes, rpe)
    return session


def adapt_week(
    week: PlannedWeek,
    readiness_level: ReadinessLevel,
    *,
    today: date,
    missed_days: Collection[date] = (),
    pain_reported: bool = False,
) -> PlannedWeek:
    """Adapt a planned week to missed days, pain, and today's readiness without cramming load.

    Rules (applied deterministically in order):
    1. Any session on a day in ``missed_days`` becomes ``rest`` (no redistribution).
    2. If ``today`` is inside the week and not in ``missed_days``:
       - ``pain_reported=True`` (overrides EVERY readiness level, including ``GREEN``) or
         ``ReadinessLevel.RED`` converts ``today``'s active session to ``rest``.
       - ``ReadinessLevel.AMBER`` downgrades ``intervals``/``tempo`` to ``easy`` (RPE <= 5) and
         reduces ``long``/``strength`` RPE by 1 (min 3), never increasing session load.
       - ``ReadinessLevel.GREEN`` leaves ``today``'s session unchanged.
    3. ``target_load`` is recomputed from the resulting sessions.
    """
    missed = set(missed_days)
    updated: list[PlannedSession] = []
    for session in week.sessions:
        if session.day in missed:
            updated.append(_rest_day(session.day))
            continue
        if session.day != today or session.kind is SessionKind.REST:
            updated.append(session)
            continue
        if pain_reported or readiness_level is ReadinessLevel.RED:
            updated.append(_rest_day(session.day))
            continue
        if readiness_level is ReadinessLevel.AMBER:
            old_rpe = session.target_rpe or 1.0
            if session.kind in (SessionKind.INTERVALS, SessionKind.TEMPO):
                new_rpe = min(old_rpe, MAX_AMBER_RPE)
                new_dur = max(1, round(session.duration_min * 0.8))
                cand = _active_day(session.day, SessionKind.EASY, new_dur, new_rpe)
            elif session.kind in (SessionKind.LONG, SessionKind.STRENGTH):
                new_rpe = max(3.0, min(old_rpe, old_rpe - 1.0))
                cand = _active_day(session.day, session.kind, session.duration_min, new_rpe)
            else:
                cand = session
            # Strictly monotonic: AMBER must never increase load.
            if cand.estimated_load > session.estimated_load:
                cand = session
            updated.append(cand)
            continue
        updated.append(session)

    new_total = round(sum(s.estimated_load for s in updated), 1)
    return PlannedWeek(
        week_index=week.week_index,
        start_day=week.start_day,
        phase=week.phase,
        target_load=new_total,
        sessions=tuple(updated),
        ramp=week.ramp,
    )
