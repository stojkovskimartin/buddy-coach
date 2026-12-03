"""Dependencies other modules use to get the authenticated user, the attempt limiter and the
caller's address, and the web session cookie (ADR-0014)."""

from __future__ import annotations

from typing import Annotated

from fastapi import BackgroundTasks, Depends, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.config import Settings
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import get_app_settings, get_event_bus, get_mailer
from buddy_coach.core.errors import AuthenticationError, PermissionDeniedError
from buddy_coach.core.events import EventBus
from buddy_coach.core.mail import Mailer, Outbox
from buddy_coach.identity.limits import AttemptLimiter
from buddy_coach.identity.schemas import CurrentUser
from buddy_coach.identity.service import IdentityService

_bearer = HTTPBearer(auto_error=False)

SESSION_COOKIE = "buddy_refresh"
"""The web app's refresh token: httpOnly, SameSite=Strict, sent only to ``/auth/web/*``."""
SESSION_COOKIE_PATH = "/api/v1/auth/web"
"""Where the browser sends the cookie: the Origin-checked web session endpoints only. Login and
verify read it to revoke the previous session; refresh and logout use it."""


class OriginNotAllowedError(PermissionDeniedError):
    """A web session request without the ``Origin`` of a configured web app (CSRF defence)."""

    code = "origin_not_allowed"
    title = "Origin not allowed"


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


def require_web_origin(
    request: Request, settings: Annotated[Settings, Depends(get_app_settings)]
) -> None:
    """Refuse a web session request unless its ``Origin`` is one of ``cors_origins``. Browsers
    send ``Origin`` on every POST, and a page cannot forge it; with SameSite=Strict this keeps
    other sites from logging a visitor in, out or refreshing with the visitor's cookie."""
    origin = request.headers.get("origin", "").rstrip("/")
    if origin not in settings.cors_origins:
        raise OriginNotAllowedError("This request must come from the Buddy Coach web app.")


def set_session_cookie(response: Response, refresh_token: str, settings: Settings) -> None:
    """Put the refresh token into the web session cookie, which scripts cannot read."""
    response.set_cookie(
        SESSION_COOKIE,
        refresh_token,
        max_age=settings.refresh_token_ttl_days * 24 * 60 * 60,
        path=SESSION_COOKIE_PATH,
        secure=settings.secure_cookies,
        httponly=True,
        samesite="strict",
    )


def clear_session_cookie(response: Response, settings: Settings) -> None:
    """End the web session on this browser (logout, password reset, account deletion)."""
    response.delete_cookie(
        SESSION_COOKIE,
        path=SESSION_COOKIE_PATH,
        secure=settings.secure_cookies,
        httponly=True,
        samesite="strict",
    )


CurrentUserDep = Annotated[CurrentUser, Depends(get_current_user)]
AttemptLimiterDep = Annotated[AttemptLimiter, Depends(get_attempt_limiter)]
ClientIpDep = Annotated[str, Depends(client_ip)]
SettingsDep = Annotated[Settings, Depends(get_app_settings)]
