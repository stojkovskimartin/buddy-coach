"""Public response models for the planning module."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel

from buddy_coach.profile.domain import BodyArea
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

    The phase follows the calendar and the loads compared are those of whole calendar weeks, so
    the plan stays the same from Monday to Sunday, apart from these adaptations.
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
    safe_start: bool = False
    """A point of the health check is open: only easy, short sessions, no strength (ADR-0035)."""
    spare_areas: list[BodyArea] = []
    """Injured areas to leave out of any exercise. Never sent to the AI provider."""
    today_session: PlannedSessionOut
    sessions: list[PlannedSessionOut]
