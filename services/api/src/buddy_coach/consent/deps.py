"""Dependencies for the consent module."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.consent.service import ConsentService
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import Clock, get_clock


def get_consent_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    clock: Annotated[Clock, Depends(get_clock)],
) -> ConsentService:
    """Build the consent service for one request (sharing the request's session)."""
    return ConsentService(session, now=clock)


ConsentServiceDep = Annotated[ConsentService, Depends(get_consent_service)]
