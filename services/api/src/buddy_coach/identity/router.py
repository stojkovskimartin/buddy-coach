"""HTTP endpoints for authentication and the current account.

The phone app gets both tokens in the body and sends the access token as a bearer header. The
web app uses ``/auth/web/*``: the refresh token lives in an httpOnly cookie and only the access
token reaches the page (ADR-0014). With two-step login, login and password reset answer
``mfa_required`` and finish at ``/auth/mfa`` (``/auth/web/mfa``) or ``/auth/password/reset/mfa``
(ADR-0017); ``/users/me/mfa/*`` turns it on and off. A lost phone and lost recovery codes start
a recovery at ``/auth/mfa/recovery``; ``/users/me/backup-email*`` manage the backup address
(ADR-0018).

``POST /auth/register`` lives in the consent router: it records the health-data consent given
at sign-up in the same transaction, and identity stays unaware of the consent module.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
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
    BackupEmailIn,
    CheckEmailOut,
    EmailChangeIn,
    EmailCodeIn,
    EmailRequest,
    LoginOut,
    LoginRequest,
    LoginTokensOut,
    MfaRequest,
    MfaRequiredOut,
    MfaStatusOut,
    MfaTokenIn,
    PasswordAndCodeIn,
    PasswordAndOptionalCodeIn,
    PasswordIn,
    RecoveryCodesOut,
    RecoveryPendingOut,
    RefreshRequest,
    ResetOut,
    ResetPasswordRequest,
    SessionOut,
    StatusOut,
    TokenPair,
    TotpCodeIn,
    TotpSetupOut,
    UserOut,
    VerifyRequest,
    WebLoginOut,
    WebLoginTokensOut,
)
from buddy_coach.identity.service import IdentityService, InvalidCodeError, MfaChallengeIssued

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
MFA_ERRORS: dict[int | str, dict[str, Any]] = {
    status.HTTP_400_BAD_REQUEST: {
        "description": "Wrong code (invalid_code); after 5 the step is burned"
    },
    status.HTTP_401_UNAUTHORIZED: {
        "description": "mfa_token expired, used, burned or for another step (mfa_expired)"
    },
    **TOO_MANY,
}
MANAGE_ERRORS: dict[int | str, dict[str, Any]] = {
    status.HTTP_403_FORBIDDEN: {"description": "Wrong password (invalid_password)"},
    status.HTTP_409_CONFLICT: {"description": "mfa_already_enabled or mfa_not_enabled"},
    **TOO_MANY,
}


def _mfa_required(challenge: MfaChallengeIssued) -> MfaRequiredOut:
    return MfaRequiredOut(mfa_token=challenge.mfa_token, expires_in=challenge.expires_in)


async def _check_mfa_limit(
    limiter: AttemptLimiterDep, service: IdentityService, ip: str, mfa_token: str
) -> str | None:
    """Second-factor attempts count per IP address and per account named in the token; returns
    that account for ``_count_failure``."""
    account = await service.mfa_limit_account(mfa_token)
    await limiter.check(AttemptAction.MFA, ip, account)
    return account


@asynccontextmanager
async def _count_failure(limiter: AttemptLimiterDep, account: str | None) -> AsyncIterator[None]:
    """A wrong second-factor code counts towards the account's daily limit (right ones do not)."""
    try:
        yield
    except InvalidCodeError:
        await limiter.record_failure(AttemptAction.MFA, account)
        raise


@router.post("/auth/login", response_model=LoginOut, responses={**NOT_VERIFIED, **TOO_MANY})
async def login(
    body: LoginRequest, service: ServiceDep, limiter: AttemptLimiterDep, ip: ClientIpDep
) -> LoginTokensOut | MfaRequiredOut:
    """Log in with email and password: the tokens (``status: "ok"``), or ``mfa_required`` with
    an ``mfa_token`` for ``/auth/mfa`` when the account has two-step login."""
    await limiter.check(AttemptAction.LOGIN, ip, normalise_email(body.email))
    result = await service.login(body.email, body.password, client_kind="mobile")
    if isinstance(result, MfaChallengeIssued):
        return _mfa_required(result)
    return LoginTokensOut(**result.model_dump())


@router.post("/auth/mfa", response_model=TokenPair, responses=MFA_ERRORS)
async def login_mfa(
    body: MfaRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> TokenPair:
    """Finish a login with a code from the authenticator app or a recovery code."""
    account = await _check_mfa_limit(limiter, service, ip, body.mfa_token)
    async with _count_failure(limiter, account):
        return await service.complete_login(
            body.mfa_token,
            body.method,
            body.code,
            mail_locale(None, accept_language),
            client_kind="mobile",
        )


@router.post(
    "/auth/mfa/recovery",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=RecoveryPendingOut,
    responses={
        status.HTTP_401_UNAUTHORIZED: {
            "description": "mfa_token expired, used or burned (mfa_expired)"
        },
        status.HTTP_403_FORBIDDEN: {
            "description": "A reset proven with the backup address's code "
            "(recovery_needs_account_address)"
        },
        **TOO_MANY,
    },
)
async def start_recovery(
    body: MfaTokenIn,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> RecoveryPendingOut:
    """The phone and the recovery codes are lost: start a recovery from a waiting login or
    reset step (the step is used up). From ``eligible_at`` (7 days) a password reset with the
    code sent to the account's own address removes two-step login; both addresses are told,
    and a login with the second factor or the owner in the settings cancels it. An open
    recovery answers its own date. A reset step proven with the backup address's code is
    refused."""
    subject = service.mfa_subject(body.mfa_token)
    await limiter.check(AttemptAction.MFA_RECOVERY, ip, str(subject) if subject else None)
    eligible_at = await service.start_recovery(body.mfa_token, mail_locale(None, accept_language))
    return RecoveryPendingOut(eligible_at=eligible_at)


@router.post("/auth/verify", response_model=TokenPair, responses={**INVALID_CODE, **TOO_MANY})
async def verify(
    body: VerifyRequest, service: ServiceDep, limiter: AttemptLimiterDep, ip: ClientIpDep
) -> TokenPair:
    """Confirm the e-mail address with the 6-digit code sent to it and the password of the
    newest sign-up, and log in. Any mismatch is 400 ``invalid_code``."""
    await limiter.check(AttemptAction.VERIFY, ip, normalise_email(body.email))
    return await service.verify_email(body.email, body.code, body.password, client_kind="mobile")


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
    "/auth/password/reset", response_model=ResetOut, responses={**INVALID_CODE, **TOO_MANY}
)
async def reset_password(
    body: ResetPasswordRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    response: Response,
    settings: SettingsDep,
    accept_language: AcceptLanguage = None,
) -> StatusOut | MfaRequiredOut:
    """Set a new password with the code from the e-mail; logs out every device (and clears this
    browser's session cookie). The address counts as confirmed. With two-step login the answer
    is ``mfa_required`` and nothing changes until ``/auth/password/reset/mfa``. The long code sent
    to the previous address after a change of the address also undoes that change."""
    # A long code counts per IP address only: a count per address would let a stranger use up the
    # attempts of someone who is undoing a change of theirs.
    account = None if service.is_undo_code(body.code) else normalise_email(body.email)
    await limiter.check(AttemptAction.RESET, ip, account)
    challenge = await service.reset_password(
        body.email, body.code, body.new_password, mail_locale(None, accept_language)
    )
    if challenge is not None:
        return _mfa_required(challenge)
    clear_session_cookie(response, settings)
    return StatusOut()


@router.post("/auth/password/reset/mfa", response_model=StatusOut, responses=MFA_ERRORS)
async def reset_password_mfa(
    body: MfaRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    response: Response,
    settings: SettingsDep,
    accept_language: AcceptLanguage = None,
) -> StatusOut:
    """Finish a password reset with the second factor: the new password is set and every
    device logged out (this browser's session cookie is cleared)."""
    account = await _check_mfa_limit(limiter, service, ip, body.mfa_token)
    async with _count_failure(limiter, account):
        await service.complete_reset(
            body.mfa_token, body.method, body.code, mail_locale(None, accept_language)
        )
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


@web.post("/login", response_model=WebLoginOut, responses={**WEB_ORIGIN, **TOO_MANY})
async def web_login(
    body: LoginRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    response: Response,
    settings: SettingsDep,
    previous: SessionCookie = None,
) -> WebLoginTokensOut | MfaRequiredOut:
    """Log in from the web app: the refresh token goes into an httpOnly cookie, and the
    browser's previous session (if any) is revoked. With two-step login: ``mfa_required``, no
    cookie, and the session starts at ``/auth/web/mfa``."""
    await limiter.check(AttemptAction.LOGIN, ip, normalise_email(body.email))
    result = await service.login(body.email, body.password, client_kind="web")
    if isinstance(result, MfaChallengeIssued):
        return _mfa_required(result)
    session = await _new_web_session(service, result, previous, response, settings)
    return WebLoginTokensOut(**session.model_dump())


@web.post("/mfa", response_model=AccessTokenOut, responses={**WEB_ORIGIN, **MFA_ERRORS})
async def web_login_mfa(
    body: MfaRequest,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    response: Response,
    settings: SettingsDep,
    previous: SessionCookie = None,
    accept_language: AcceptLanguage = None,
) -> AccessTokenOut:
    """``/auth/mfa`` for the web app: the refresh token goes into an httpOnly cookie, and the
    browser's previous session (if any) is revoked."""
    account = await _check_mfa_limit(limiter, service, ip, body.mfa_token)
    async with _count_failure(limiter, account):
        pair = await service.complete_login(
            body.mfa_token,
            body.method,
            body.code,
            mail_locale(None, accept_language),
            client_kind="web",
        )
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
    pair = await service.verify_email(body.email, body.code, body.password, client_kind="web")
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
    return await service.account(current.id)


@router.put(
    "/users/me/email",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=CheckEmailOut,
    responses={
        **INVALID_CODE,
        status.HTTP_403_FORBIDDEN: {"description": "Wrong password (invalid_password)"},
        status.HTTP_409_CONFLICT: {
            "description": "Changed less than 7 days ago (email_changed_recently)"
        },
        status.HTTP_422_UNPROCESSABLE_CONTENT: {
            "description": "Already the account's address (email_same)"
        },
        **TOO_MANY,
    },
    tags=["users"],
)
async def request_email_change(
    body: EmailChangeIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> CheckEmailOut:
    """Ask for another address of the account (the password, and a code from the app or a recovery
    code while two-step login is on). A code goes to the new address; until it is confirmed at
    ``/users/me/email/verify`` nothing changes. The answer is the same for an address that is
    taken: only its inbox tells. The current addresses get a notice."""
    await limiter.check(AttemptAction.EMAIL_CHANGE, ip, str(current.id))
    await service.request_email_change(
        current.id, body.email, body.password, body.code, mail_locale(None, accept_language)
    )
    return CheckEmailOut()


@router.post(
    "/users/me/email/verify",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**INVALID_CODE, **TOO_MANY},
    tags=["users"],
)
async def confirm_email_change(
    body: EmailCodeIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> None:
    """Change the address with the code sent to the new one, from a session that has not ended.
    Every other session ends; for 7 days the code sent to the previous address undoes it."""
    await limiter.check(AttemptAction.EMAIL_CHANGE, ip, str(current.id))
    await service.confirm_email_change(
        current.id, current.session_id, body.code, mail_locale(None, accept_language)
    )


@router.get("/users/me/sessions", response_model=list[SessionOut], tags=["users"])
async def list_sessions(current: CurrentUserDep, service: ServiceDep) -> list[SessionOut]:
    """List active, unexpired sessions for the authenticated account."""
    return await service.list_sessions(current.id, current.session_id)


@router.delete(
    "/users/me/sessions/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={status.HTTP_404_NOT_FOUND: {"description": "Session not found"}},
    tags=["users"],
)
async def revoke_session(
    session_id: uuid.UUID, current: CurrentUserDep, service: ServiceDep
) -> None:
    """Log out one active session of the authenticated account."""
    await service.revoke_session(current.id, session_id)


@router.delete(
    "/users/me/sessions",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        status.HTTP_409_CONFLICT: {
            "description": "Access token has no session id yet; refresh first"
        }
    },
    tags=["users"],
)
async def revoke_other_sessions(current: CurrentUserDep, service: ServiceDep) -> None:
    """Log out every other active session of the authenticated account."""
    await service.revoke_other_sessions(current.id, current.session_id)


@router.get("/users/me/mfa", response_model=MfaStatusOut, tags=["users"])
async def mfa_status(current: CurrentUserDep, service: ServiceDep) -> MfaStatusOut:
    """Whether two-step login is on, how many recovery codes are left, the backup address
    (masked) and an open recovery with its date."""
    return await service.mfa_status(current.id)


@router.post(
    "/users/me/mfa/recovery/cancel", status_code=status.HTTP_204_NO_CONTENT, tags=["users"]
)
async def cancel_recovery(
    current: CurrentUserDep, service: ServiceDep, accept_language: AcceptLanguage = None
) -> None:
    """Cancel an open recovery (someone said the phone and the recovery codes are lost); both
    addresses get a notice. 204 also when none is open. No attempt limit: it needs a session,
    and only an open recovery (limited to start) sends mail."""
    await service.cancel_recovery(current.id, mail_locale(None, accept_language))


@router.put(
    "/users/me/backup-email",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=CheckEmailOut,
    responses={
        **INVALID_CODE,
        status.HTTP_403_FORBIDDEN: {"description": "Wrong password (invalid_password)"},
        status.HTTP_422_UNPROCESSABLE_CONTENT: {
            "description": "The account's own address (backup_email_same)"
        },
        **TOO_MANY,
    },
    tags=["users"],
)
async def set_backup_email(
    body: BackupEmailIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> CheckEmailOut:
    """Add or replace the backup address (the password, and a code from the app or a recovery
    code while two-step login is on). A code goes to the new address; it gets security notices
    and reset codes once confirmed at ``/users/me/backup-email/verify``. It is never a login
    name and never a second factor."""
    await limiter.check(AttemptAction.BACKUP_EMAIL, ip, str(current.id))
    await service.set_backup_email(
        current.id, body.email, body.password, body.code, mail_locale(None, accept_language)
    )
    return CheckEmailOut()


@router.post(
    "/users/me/backup-email/verify",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**INVALID_CODE, **TOO_MANY},
    tags=["users"],
)
async def verify_backup_email(
    body: EmailCodeIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
) -> None:
    """Confirm the backup address with the code sent to it."""
    await limiter.check(AttemptAction.BACKUP_EMAIL, ip, str(current.id))
    await service.verify_backup_email(current.id, current.session_id, body.code)


@router.post(
    "/users/me/backup-email/remove",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        **INVALID_CODE,
        status.HTTP_403_FORBIDDEN: {"description": "Wrong password (invalid_password)"},
        **TOO_MANY,
    },
    tags=["users"],
)
async def remove_backup_email(
    body: PasswordAndOptionalCodeIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> None:
    """Remove the backup address (the password, and a code while two-step login is on)."""
    await limiter.check(AttemptAction.BACKUP_EMAIL, ip, str(current.id))
    await service.remove_backup_email(
        current.id, body.password, body.code, mail_locale(None, accept_language)
    )


@router.post(
    "/users/me/mfa/totp", response_model=TotpSetupOut, responses=MANAGE_ERRORS, tags=["users"]
)
async def start_totp(
    body: PasswordIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
) -> TotpSetupOut:
    """Start setting up an authenticator app (needs the password): a new secret and its
    ``otpauth://`` link for the QR code. Two-step login is on only after ``confirm``."""
    await limiter.check(AttemptAction.MFA_MANAGE, ip, str(current.id))
    secret, uri = await service.start_totp(current.id, body.password)
    return TotpSetupOut(secret=secret, otpauth_uri=uri)


@router.post(
    "/users/me/mfa/totp/confirm",
    response_model=RecoveryCodesOut,
    responses={**INVALID_CODE, **MANAGE_ERRORS},
    tags=["users"],
)
async def confirm_totp(
    body: TotpCodeIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> RecoveryCodesOut:
    """Turn two-step login on with the first code from the app; answers ten recovery codes,
    shown only this once. Every session of the account ends (refresh tokens revoked): clients
    log in again, now with the second factor."""
    await limiter.check(AttemptAction.MFA_MANAGE, ip, str(current.id))
    codes = await service.confirm_totp(
        current.id, current.session_id, body.code, mail_locale(None, accept_language)
    )
    return RecoveryCodesOut(recovery_codes=codes)


@router.post(
    "/users/me/mfa/totp/disable",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**INVALID_CODE, **MANAGE_ERRORS},
    tags=["users"],
)
async def disable_totp(
    body: PasswordAndCodeIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> None:
    """Turn two-step login off with the password and a code from the app or a recovery code;
    the secret and every recovery code are deleted and every session ends (log in again)."""
    await limiter.check(AttemptAction.MFA_MANAGE, ip, str(current.id))
    await service.disable_totp(
        current.id, body.password, body.code, mail_locale(None, accept_language)
    )


@router.post(
    "/users/me/mfa/recovery-codes",
    response_model=RecoveryCodesOut,
    responses={**INVALID_CODE, **MANAGE_ERRORS},
    tags=["users"],
)
async def renew_recovery_codes(
    body: PasswordAndCodeIn,
    current: CurrentUserDep,
    service: ServiceDep,
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
    accept_language: AcceptLanguage = None,
) -> RecoveryCodesOut:
    """Ten new recovery codes (the old ones stop working); needs the password and a code from
    the app or a recovery code."""
    await limiter.check(AttemptAction.MFA_MANAGE, ip, str(current.id))
    codes = await service.renew_recovery_codes(
        current.id, body.password, body.code, mail_locale(None, accept_language)
    )
    return RecoveryCodesOut(recovery_codes=codes)
