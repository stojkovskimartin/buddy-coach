"""HTTP endpoints for authentication and the current account.

The phone app gets both tokens in the body and sends the access token as a bearer header. The
web app uses ``/auth/web/*``: the refresh token lives in an httpOnly cookie and only the access
token reaches the page (ADR-0014).

``POST /auth/register`` lives in the consent router: it records the health-data consent given
at sign-up in the same transaction, and identity stays unaware of the consent module.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Cookie, Depends, Header, Response, status
from fastapi.responses import JSONResponse

from buddy_coach.core.errors import AuthenticationError, problem_response
from buddy_coach.core.mail import mail_locale
from buddy_coach.identity.deps import (
    SESSION_COOKIE,
    AttemptLimiterDep,
    ClientIpDep,
    CurrentUserDep,
    SettingsDep,
    clear_session_cookie,
    get_identity_service,
    require_web_origin,
    set_session_cookie,
)
from buddy_coach.identity.domain import AttemptAction, normalise_email
from buddy_coach.identity.schemas import (
    AccessTokenOut,
    CheckEmailOut,
    EmailRequest,
    LoginRequest,
    RefreshRequest,
    ResetPasswordRequest,
    StatusOut,
    TokenPair,
    UserOut,
    VerifyRequest,
)
from buddy_coach.identity.service import IdentityService

router = APIRouter(tags=["auth"])
web = APIRouter(prefix="/auth/web", tags=["auth"], dependencies=[Depends(require_web_origin)])
ServiceDep = Annotated[IdentityService, Depends(get_identity_service)]
AcceptLanguage = Annotated[str | None, Header()]

TOO_MANY: dict[int | str, dict[str, Any]] = {
    status.HTTP_429_TOO_MANY_REQUESTS: {"description": "too_many_attempts (Retry-After)"}
}
NOT_VERIFIED: dict[int | str, dict[str, Any]] = {
    status.HTTP_403_FORBIDDEN: {
        "description": "Correct password, e-mail not confirmed yet (email_not_verified)"
    }
}
WEB_ORIGIN: dict[int | str, dict[str, Any]] = {
    status.HTTP_403_FORBIDDEN: {
        "description": "Origin is not a configured web app (origin_not_allowed); on login also "
        "email_not_verified"
    }
}
INVALID_CODE: dict[int | str, dict[str, Any]] = {
    status.HTTP_400_BAD_REQUEST: {"description": "Wrong, expired or used-up code (invalid_code)"}
}


@router.post("/auth/login", response_model=TokenPair, responses={**NOT_VERIFIED, **TOO_MANY})
async def login(
    body: LoginRequest, service: ServiceDep, limiter: AttemptLimiterDep, ip: ClientIpDep
) -> TokenPair:
    """Log in with email and password."""
    await limiter.check(AttemptAction.LOGIN, ip, normalise_email(body.email))
    return await service.login(body.email, body.password)


@router.post("/auth/verify", response_model=TokenPair, responses={**INVALID_CODE, **TOO_MANY})
async def verify(
    body: VerifyRequest, service: ServiceDep, limiter: AttemptLimiterDep, ip: ClientIpDep
) -> TokenPair:
    """Confirm the e-mail address with the 6-digit code sent to it and the password of the
    newest sign-up, and log in. Any mismatch is 400 ``invalid_code``."""
    await limiter.check(AttemptAction.VERIFY, ip, normalise_email(body.email))
    return await service.verify_email(body.email, body.code, body.password)


@router.post(
    "/auth/verify/resend",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=CheckEmailOut,
    responses=TOO_MANY,
)
async def resend_verification(
    body: EmailRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> CheckEmailOut:
    """Send a new code to an unverified account (at most one a minute). Always 202."""
    await limiter.check(AttemptAction.RESEND, ip, normalise_email(body.email))
    await service.resend_verification(body.email, mail_locale(body.locale, accept_language))
    return CheckEmailOut()


@router.post(
    "/auth/password/forgot",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=CheckEmailOut,
    responses=TOO_MANY,
)
async def forgot_password(
    body: EmailRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> CheckEmailOut:
    """E-mail a code to set a new password, if the address has an account. Always 202."""
    await limiter.check(AttemptAction.FORGOT, ip, normalise_email(body.email))
    await service.forgot_password(body.email, mail_locale(body.locale, accept_language))
    return CheckEmailOut()


@router.post(
    "/auth/password/reset", response_model=StatusOut, responses={**INVALID_CODE, **TOO_MANY}
)
async def reset_password(
    body: ResetPasswordRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    response: Response,
    settings: SettingsDep,
) -> StatusOut:
    """Set a new password with the code from the e-mail; logs out every device (and clears this
    browser's session cookie). The address counts as confirmed."""
    await limiter.check(AttemptAction.RESET, ip, normalise_email(body.email))
    await service.reset_password(body.email, body.code, body.new_password)
    clear_session_cookie(response, settings)
    return StatusOut()


@router.post("/auth/refresh", response_model=TokenPair)
async def refresh(body: RefreshRequest, service: ServiceDep) -> TokenPair:
    """Rotate the refresh token and get a new access token."""
    return await service.refresh(body.refresh_token)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(body: RefreshRequest, service: ServiceDep) -> None:
    """Revoke a refresh token."""
    await service.logout(body.refresh_token)


def _web_session(response: Response, pair: TokenPair, settings: SettingsDep) -> AccessTokenOut:
    set_session_cookie(response, pair.refresh_token, settings)
    return AccessTokenOut(access_token=pair.access_token, expires_in=pair.expires_in)


SessionCookie = Annotated[str | None, Cookie(alias=SESSION_COOKIE, max_length=2048)]


async def _new_web_session(
    service: IdentityService,
    pair: TokenPair,
    previous: str | None,
    response: Response,
    settings: SettingsDep,
) -> AccessTokenOut:
    """Start a web session after a login, revoking the session this browser had before (an
    invalid or already revoked one is ignored), so its cookie cannot outlive the new one."""
    if previous:
        await service.logout(previous)
    return _web_session(response, pair, settings)


@web.post("/login", response_model=AccessTokenOut, responses={**WEB_ORIGIN, **TOO_MANY})
async def web_login(
    body: LoginRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    response: Response,
    settings: SettingsDep,
    previous: SessionCookie = None,
) -> AccessTokenOut:
    """Log in from the web app: the refresh token goes into an httpOnly cookie, and the
    browser's previous session (if any) is revoked."""
    await limiter.check(AttemptAction.LOGIN, ip, normalise_email(body.email))
    pair = await service.login(body.email, body.password)
    return await _new_web_session(service, pair, previous, response, settings)


@web.post(
    "/verify", response_model=AccessTokenOut, responses={**WEB_ORIGIN, **INVALID_CODE, **TOO_MANY}
)
async def web_verify(
    body: VerifyRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    response: Response,
    settings: SettingsDep,
    previous: SessionCookie = None,
) -> AccessTokenOut:
    """``/auth/verify`` for the web app: the refresh token goes into an httpOnly cookie, and the
    browser's previous session (if any) is revoked."""
    await limiter.check(AttemptAction.VERIFY, ip, normalise_email(body.email))
    pair = await service.verify_email(body.email, body.code, body.password)
    return await _new_web_session(service, pair, previous, response, settings)


@web.post("/session/refresh", response_model=AccessTokenOut, responses=WEB_ORIGIN)
async def web_refresh(
    service: ServiceDep,
    response: Response,
    settings: SettingsDep,
    refresh_token: SessionCookie = None,
) -> AccessTokenOut | JSONResponse:
    """Rotate the session cookie and get a new access token. Without a valid session: 401, and
    the cookie is cleared so the browser stops sending a dead token."""
    try:
        if not refresh_token:
            raise AuthenticationError("No session.")
        return _web_session(response, await service.refresh(refresh_token), settings)
    except AuthenticationError as exc:
        refused = problem_response(exc)
        clear_session_cookie(refused, settings)
        return refused


@web.post("/session/logout", status_code=status.HTTP_204_NO_CONTENT, responses=WEB_ORIGIN)
async def web_logout(
    service: ServiceDep, settings: SettingsDep, refresh_token: SessionCookie = None
) -> Response:
    """Revoke the session's refresh token and clear the cookie."""
    if refresh_token:
        await service.logout(refresh_token)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_session_cookie(response, settings)
    return response


router.include_router(web)


@router.get("/users/me", response_model=UserOut, tags=["users"])
async def me(current: CurrentUserDep, service: ServiceDep) -> UserOut:
    """Return the authenticated account."""
    return UserOut.model_validate(await service.get_user(current.id))
