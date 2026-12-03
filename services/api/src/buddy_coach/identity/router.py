"""HTTP endpoints for authentication and the current account.

``POST /auth/register`` lives in the consent router: it records the health-data consent given
at sign-up in the same transaction, and identity stays unaware of the consent module.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, status

from buddy_coach.core.mail import mail_locale
from buddy_coach.identity.deps import (
    AttemptLimiterDep,
    ClientIpDep,
    CurrentUserDep,
    get_identity_service,
)
from buddy_coach.identity.domain import AttemptAction, normalise_email
from buddy_coach.identity.schemas import (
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
ServiceDep = Annotated[IdentityService, Depends(get_identity_service)]
AcceptLanguage = Annotated[str | None, Header()]

TOO_MANY: dict[int | str, dict[str, Any]] = {
    status.HTTP_429_TOO_MANY_REQUESTS: {"description": "too_many_attempts (Retry-After)"}
}
INVALID_CODE: dict[int | str, dict[str, Any]] = {
    status.HTTP_400_BAD_REQUEST: {"description": "Wrong, expired or used-up code (invalid_code)"}
}


@router.post(
    "/auth/login",
    response_model=TokenPair,
    responses={
        status.HTTP_403_FORBIDDEN: {
            "description": "Correct password, e-mail not confirmed yet (email_not_verified)"
        },
        **TOO_MANY,
    },
)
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
    body: ResetPasswordRequest, service: ServiceDep, limiter: AttemptLimiterDep, ip: ClientIpDep
) -> StatusOut:
    """Set a new password with the code from the e-mail; logs out every device. The address
    counts as confirmed."""
    await limiter.check(AttemptAction.RESET, ip, normalise_email(body.email))
    await service.reset_password(body.email, body.code, body.new_password)
    return StatusOut()


@router.post("/auth/refresh", response_model=TokenPair)
async def refresh(body: RefreshRequest, service: ServiceDep) -> TokenPair:
    """Rotate the refresh token and get a new access token."""
    return await service.refresh(body.refresh_token)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(body: RefreshRequest, service: ServiceDep) -> None:
    """Revoke a refresh token."""
    await service.logout(body.refresh_token)


@router.get("/users/me", response_model=UserOut, tags=["users"])
async def me(current: CurrentUserDep, service: ServiceDep) -> UserOut:
    """Return the authenticated account."""
    return UserOut.model_validate(await service.get_user(current.id))
