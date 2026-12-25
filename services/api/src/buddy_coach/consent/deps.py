"""Dependencies for the consent module: its service, and the health-data consent check that
the app factory puts on every router processing health data (ADR-0016)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import Depends, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.consent.service import ConsentService
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.core.errors import ConsentRequiredError
from buddy_coach.identity.deps import CurrentUserDep


def get_consent_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    clock: Annotated[Clock, Depends(get_clock)],
) -> ConsentService:
    """Build the consent service for one request (sharing the request's session)."""
    return ConsentService(session, now=clock)


ConsentServiceDep = Annotated[ConsentService, Depends(get_consent_service)]


OPEN_WITHOUT_HEALTH_DATA_CONSENT: frozenset[tuple[str, str]] = frozenset(
    {
        # Removing what is stored never needs the consent (ADR-0016).
        ("DELETE", "/body/weights/{weight_id}"),
        ("DELETE", "/meals/entries/{entry_id}"),
        ("DELETE", "/workouts/{workout_id}"),
        ("DELETE", "/photos/{photo_id}"),
        ("DELETE", "/integrations/{provider}"),
        ("DELETE", "/recovery/{source}"),
        # Which accounts are connected (status only, no health values), to disconnect them.
        ("GET", "/integrations"),
    }
)
"""(method, route path) on protected routers that stay open. The path is the route's own, as
FastAPI puts it in ``scope["route"]`` (its router's prefix included, without ``/api/v1``)."""


async def require_health_data_consent(
    request: Request, current: CurrentUserDep, consents: ConsentServiceDep
) -> None:
    """Refuse with 403 ``consent_required`` (purpose ``health_data``) unless the user's newest
    health-data decision grants its current version, or the endpoint is on
    ``OPEN_WITHOUT_HEALTH_DATA_CONSENT``. One indexed query; the user and the session are the
    request's own (FastAPI resolves each dependency once per request), so an unauthenticated
    call still gets 401 first."""
    route = request.scope.get("route")
    if (request.method, getattr(route, "path", None)) in OPEN_WITHOUT_HEALTH_DATA_CONSENT:
        return
    if not await consents.has_consent(current.id, ConsentPurpose.HEALTH_DATA):
        raise ConsentRequiredError(ConsentPurpose.HEALTH_DATA.value)


HEALTH_DATA_CONSENT = Depends(require_health_data_consent)
"""For ``include_router(..., dependencies=[HEALTH_DATA_CONSENT])`` in the app factory."""

HEALTH_DATA_CONSENT_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_403_FORBIDDEN: {
        "description": "No current health-data consent (consent_required, purpose health_data)"
    }
}
"""The 403 every protected router documents in the API contract."""
