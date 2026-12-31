"""Read-only planning use cases: generate and adapt this week's training plan."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import Protocol

from buddy_coach.checkin.schemas import CheckinOut
from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import NotFoundError
from buddy_coach.planning.schemas import PlannedSessionOut, PlannedWeekOut
from buddy_coach.profile.domain import GoalStatus
from buddy_coach.science.planning import (
    EVENT_GOALS,
    Phase,
    PlanGoal,
    PlanInput,
    PlannedWeek,
    adapt_week,
    phases_on,
    plan_week,
    quiet_around_races,
    reference_load,
)
from buddy_coach.science.training import ReadinessLevel
from buddy_coach.workouts.schemas import LoadOut

ONBOARDING_NEEDED = "Complete onboarding first."
LOAD_DAYS = 21
"""Enough days before today for the two whole calendar weeks before this one, also on a Sunday."""


class ProfileLike(Protocol):
    @property
    def experience(self) -> object: ...
    @property
    def available_days_per_week(self) -> int: ...
    @property
    def minutes_per_session(self) -> int: ...
    @property
    def timezone(self) -> str: ...


class GoalLike(Protocol):
    @property
    def goal_type(self) -> object: ...
    @property
    def priority(self) -> object: ...
    @property
    def status(self) -> object: ...
    @property
    def target_date(self) -> date | None: ...
    @property
    def created_at(self) -> datetime: ...


class WorkoutLike(Protocol):
    day: date
    pain: bool


class ProfileReader(Protocol):
    async def find_profile(self, user_id: uuid.UUID) -> ProfileLike | None: ...

    async def list_goals(
        self, user_id: uuid.UUID, status: GoalStatus | None
    ) -> Sequence[GoalLike]: ...


class CheckinReader(Protocol):
    async def get(self, user_id: uuid.UUID, day: date) -> CheckinOut: ...


class WorkoutReader(Protocol):
    async def load(self, user_id: uuid.UUID, days: int) -> LoadOut: ...

    async def history(
        self, user_id: uuid.UUID, start: date, end: date
    ) -> Sequence[WorkoutLike]: ...


def _enum_value(val: object) -> str:
    return str(getattr(val, "value", val))


class PlanningService:
    """Computes this week's adapted training plan from profile, goals, check-in and workouts."""

    def __init__(
        self,
        profiles: ProfileReader,
        checkins: CheckinReader,
        workouts: WorkoutReader,
        *,
        now: Clock,
    ) -> None:
        self._profiles = profiles
        self._checkins = checkins
        self._workouts = workouts
        self._now = now

    async def current_week(self, user_id: uuid.UUID) -> PlannedWeekOut:
        """Return the athlete's Monday-based week adapted to readiness, pain and missed days."""
        profile = await self._profiles.find_profile(user_id)
        if profile is None:
            raise NotFoundError(ONBOARDING_NEEDED)

        today = local_date(self._now(), profile.timezone)
        week_start = today - timedelta(days=today.weekday())

        goals = [
            g
            for g in await self._profiles.list_goals(user_id, None)
            if _enum_value(g.status) != GoalStatus.ABANDONED.value
        ]
        primary = next(
            (
                g
                for g in goals
                if _enum_value(g.status) == GoalStatus.ACTIVE.value
                and _enum_value(g.priority) == "primary"
            ),
            None,
        )
        plan_goal = (
            PlanGoal(_enum_value(primary.goal_type)) if primary else PlanGoal.GENERAL_FITNESS
        )
        # Achieved and replaced goals count too: the days after a race stay quiet.
        races = {
            g.target_date
            for g in goals
            if g.target_date is not None and PlanGoal(_enum_value(g.goal_type)) in EVENT_GOALS
        }
        logged = await self._workouts.history(user_id, week_start, today)
        logged_days = {w.day for w in logged}
        missed_days = [
            week_start + timedelta(days=i)
            for i in range((today - week_start).days)
            if (week_start + timedelta(days=i)) not in logged_days
        ]

        try:
            today_checkin: CheckinOut | None = await self._checkins.get(user_id, today)
        except NotFoundError:
            today_checkin = None

        readiness_level = (
            ReadinessLevel(today_checkin.readiness.level.value)
            if today_checkin is not None
            else None
        )
        pain_reported = bool(today_checkin and today_checkin.pain) or any(
            w.pain for w in logged if w.day == today
        )

        load = await self._workouts.load(user_id, LOAD_DAYS)

        def week_load(start: date) -> float:
            """Load trained in a calendar week; a race is no training to build on."""
            days = {start + timedelta(days=n) for n in range(7)} - races
            return round(sum(d.load for d in load.days if d.day in days), 1)

        def phases(start: date) -> tuple[tuple[Phase, ...], int]:
            since = local_date(primary.created_at, profile.timezone) if primary else today
            return phases_on(
                start,
                plan_goal,
                goal_since=min(since, today),
                target_day=primary.target_date if primary else None,
                races=races,
            )

        def build(start: date, ref_load: float, *, after_recovery: bool) -> PlannedWeek:
            inp = PlanInput(
                goal_type=plan_goal,
                experience=_enum_value(profile.experience),
                available_days_per_week=profile.available_days_per_week,
                minutes_per_session=profile.minutes_per_session,
                start_day=start,
            )
            block, index = phases(start)
            week = plan_week(inp, block, index, ref_load=ref_load, after_recovery=after_recovery)
            return quiet_around_races(week, races)

        last_week = week_start - timedelta(days=7)
        ref_load = week_load(last_week)
        block, index = phases(week_start)
        last_block, last_index = phases(last_week)
        last_phase = last_block[last_index]
        if last_phase is Phase.RECOVERY or (
            last_phase is Phase.TAPER and block[index] is Phase.TAPER
        ):
            before = week_load(week_start - timedelta(days=14))
            planned = build(last_week, before, after_recovery=False).target_load
            ref_load = reference_load(ref_load, before, planned)
        raw_week = build(week_start, ref_load, after_recovery=last_phase is Phase.RECOVERY)
        adapted = adapt_week(
            raw_week,
            readiness_level or ReadinessLevel.GREEN,
            today=today,
            missed_days=missed_days,
            pain_reported=pain_reported,
        )
        sessions = [
            PlannedSessionOut(
                day=s.day,
                kind=s.kind,
                duration_min=s.duration_min,
                target_rpe=s.target_rpe,
                estimated_load=s.estimated_load,
            )
            for s in adapted.sessions
        ]
        today_session = next(s for s in sessions if s.day == today)
        return PlannedWeekOut(
            week_start=adapted.start_day,
            today=today,
            goal=plan_goal,
            phase=adapted.phase,
            target_load=adapted.target_load,
            max_allowed_load=adapted.ramp.max_allowed_load,
            ramp_verdict=adapted.ramp.verdict,
            adapted_for_readiness=readiness_level,
            pain_reported=pain_reported,
            today_session=today_session,
            sessions=sessions,
        )
