"""Public response models for the planning module."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel

from buddy_coach.science.planning import Phase, PlanGoal, SessionKind
from buddy_coach.science.training import RampVerdict, ReadinessLevel


class PlannedSessionOut(BaseModel):
    """One planned day of the athlete's week (rest days carry ``duration_min=0`` and no RPE)."""

    day: date
    kind: SessionKind
    duration_min: int
    target_rpe: float | None
    estimated_load: float


class PlannedWeekOut(BaseModel):
    """This week's periodised training plan adapted to check-in readiness, pain and missed days.

    ``last_week_load`` comes from the rolling ``[today - 13, today - 7]`` window returned by
    ``workouts.load(user_id, 7)``, so the baseline shifts smoothly day to day.
    """

    week_start: date
    today: date
    goal: PlanGoal
    phase: Phase
    target_load: float
    max_allowed_load: float
    ramp_verdict: RampVerdict
    adapted_for_readiness: ReadinessLevel | None
    pain_reported: bool
    today_session: PlannedSessionOut
    sessions: list[PlannedSessionOut]
