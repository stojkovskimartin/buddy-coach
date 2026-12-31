"""HTTP endpoints for training plans."""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Response, status

from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.core.errors import NotFoundError, ValidationFailedError
from buddy_coach.identity.deps import CurrentUserDep
from buddy_coach.planning.deps import PlanningServiceDep
from buddy_coach.planning.export import (
    ICS_CONTENT_TYPE,
    ZWO_CONTENT_TYPE,
    export_session_zwo,
    export_week_ics,
)
from buddy_coach.planning.schemas import PlannedWeekOut
from buddy_coach.science.planning import SessionKind

router = APIRouter(prefix="/planning", tags=["planning"])

_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {"description": "No profile yet (complete onboarding first)"}
}
_ICS_RESPONSES: dict[int | str, dict[str, Any]] = {
    **_NOT_FOUND,
    status.HTTP_200_OK: {
        "description": "RFC 5545 calendar file of this week's active planned sessions",
        "content": {"text/calendar": {"schema": {"type": "string"}}},
    },
}
_ZWO_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {
        "description": "No profile yet, or the date is outside this week's plan"
    },
    status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "The chosen day is a rest day"},
    status.HTTP_200_OK: {
        "description": "Structured .zwo workout XML for the chosen active day",
        "content": {"application/xml": {"schema": {"type": "string"}}},
    },
}


@router.get("/week", response_model=PlannedWeekOut, responses=_NOT_FOUND)
async def current_week(current: CurrentUserDep, service: PlanningServiceDep) -> PlannedWeekOut:
    """This week's periodised training plan adapted to check-in readiness, pain and missed days."""
    return await service.current_week(current.id)


@router.get("/week/export.ics", response_class=Response, responses=_ICS_RESPONSES)
async def export_week_calendar(
    current: CurrentUserDep,
    service: PlanningServiceDep,
    clock: Annotated[Clock, Depends(get_clock)],
) -> Response:
    """Download this week's active planned sessions as an RFC 5545 ``.ics`` calendar file."""
    week = await service.current_week(current.id)
    body = export_week_ics(week, dtstamp=clock())
    filename = f"buddy-coach-week-{week.week_start.isoformat()}.ics"
    return Response(
        content=body,
        media_type=ICS_CONTENT_TYPE,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/days/{day}/export.zwo", response_class=Response, responses=_ZWO_RESPONSES)
async def export_day_zwo(
    day: date,
    current: CurrentUserDep,
    service: PlanningServiceDep,
) -> Response:
    """Download one active planned day of this week as a structured ``.zwo`` workout file."""
    week = await service.current_week(current.id)
    session = next((s for s in week.sessions if s.day == day), None)
    if session is None:
        raise NotFoundError("This day is outside the current training week.")
    if session.kind is SessionKind.REST or session.duration_min <= 0:
        raise ValidationFailedError("Rest days have no workout to export.", reason="rest_day")
    if session.kind is SessionKind.STRENGTH:
        raise ValidationFailedError(
            "A strength session is not a cycling workout.", reason="strength_session"
        )
    body = export_session_zwo(session)
    filename = f"buddy-coach-{session.day.isoformat()}-{session.kind.value}.zwo"
    return Response(
        content=body,
        media_type=ZWO_CONTENT_TYPE,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )
