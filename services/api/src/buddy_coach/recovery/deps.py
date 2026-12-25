"""Dependencies for the recovery module."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.db import get_session
from buddy_coach.core.deps import Clock, get_clock, get_event_bus
from buddy_coach.core.events import EventBus
from buddy_coach.profile.service import ProfileService
from buddy_coach.recovery.service import RecoveryService


def get_recovery_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    events: Annotated[EventBus, Depends(get_event_bus)],
    clock: Annotated[Clock, Depends(get_clock)],
) -> RecoveryService:
    """Build the recovery service for one request (sharing the request's session)."""
    return RecoveryService(session, ProfileService(session, events), now=clock)


RecoveryServiceDep = Annotated[RecoveryService, Depends(get_recovery_service)]
