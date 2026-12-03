"""Dependencies other modules use to get the authenticated user, the attempt limiter and the
caller's address."""

from __future__ import annotations

from typing import Annotated

from fastapi import BackgroundTasks, Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.config import Settings
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import get_app_settings, get_event_bus, get_mailer
from buddy_coach.core.errors import AuthenticationError
from buddy_coach.core.events import EventBus
from buddy_coach.core.mail import Mailer, Outbox
from buddy_coach.identity.limits import AttemptLimiter
from buddy_coach.identity.schemas import CurrentUser
from buddy_coach.identity.service import IdentityService

_bearer = HTTPBearer(auto_error=False)


def get_identity_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    events: Annotated[EventBus, Depends(get_event_bus)],
    mailer: Annotated[Mailer, Depends(get_mailer)],
    background: BackgroundTasks,
) -> IdentityService:
    """Build the identity service for one request; its mails go out after the response."""
    return IdentityService(session, settings, events, Outbox(mailer, background))


def get_attempt_limiter(
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> AttemptLimiter:
    """The attempt limiter, sharing the request's session."""
    return AttemptLimiter(session, settings)


def client_ip(request: Request) -> str:
    """The caller's IP address. Behind Caddy, uvicorn takes it from the forwarded headers of
    Caddy's fixed address only (infra/production), so a client cannot choose it."""
    return request.client.host if request.client else "unknown"


async def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    service: Annotated[IdentityService, Depends(get_identity_service)],
) -> CurrentUser:
    """Require a valid bearer access token."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AuthenticationError("Missing bearer token.")
    return await service.authenticate_access_token(credentials.credentials)


CurrentUserDep = Annotated[CurrentUser, Depends(get_current_user)]
AttemptLimiterDep = Annotated[AttemptLimiter, Depends(get_attempt_limiter)]
ClientIpDep = Annotated[str, Depends(client_ip)]
