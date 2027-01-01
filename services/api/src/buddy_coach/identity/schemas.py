"""Public request/response models of the identity module."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

from buddy_coach.identity.domain import CODE_DIGITS, MfaMethod

PASSWORD_MIN_LENGTH = 10
PASSWORD_MAX_LENGTH = 128
CODE_PATTERN = rf"^\s*[0-9]{{{CODE_DIGITS}}}\s*$"
RESET_CODE_PATTERN = rf"^\s*([0-9]{{{CODE_DIGITS}}}|[A-Za-z2-7]{{5}}[\s-]?[A-Za-z2-7]{{5}})\s*$"

MailLanguage = Literal["en", "de", "mk"]
ClientKind = Literal["web", "mobile", "app"]
_CLIENT_KIND_DESCRIPTION = "``app``: not known, a login from before the kind was stored"
_LOCALE_DESCRIPTION = "Language of the e-mail; without it, the request's Accept-Language"


class CheckEmailOut(BaseModel):
    """The same answer whether or not the address has an account: look in the inbox."""

    status: Literal["check_email"] = "check_email"


class StatusOut(BaseModel):
    """The request was carried out."""

    status: Literal["ok"] = "ok"


class RegisterRequest(BaseModel):
    """Create an account."""

    email: EmailStr
    password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=PASSWORD_MAX_LENGTH)
    health_data_consent: bool = Field(
        strict=True, description="Explicit consent to processing health data; must be true"
    )
    health_data_consent_version: int | None = Field(
        default=None,
        description="The version of the consent text the user was shown. Missing or another "
        "than the current one: 409 consent_text_outdated, no account is created",
    )
    locale: MailLanguage | None = Field(default=None, description=_LOCALE_DESCRIPTION)

    @field_validator("health_data_consent")
    @classmethod
    def _consent_given(cls, value: bool) -> bool:
        if not value:
            msg = "Buddy Coach needs your consent to process health data to create an account."
            raise ValueError(msg)
        return value


class LoginRequest(BaseModel):
    """Exchange credentials for tokens."""

    email: EmailStr
    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)


class VerifyRequest(BaseModel):
    """Confirm the e-mail address with the code sent to it and the password chosen at sign-up."""

    email: EmailStr
    code: str = Field(pattern=CODE_PATTERN, description="The 6-digit code from the e-mail")
    password: str = Field(
        min_length=1,
        max_length=PASSWORD_MAX_LENGTH,
        description="The password of the newest sign-up with this address",
    )


class EmailRequest(BaseModel):
    """Ask for a code by e-mail (a new verification code, or one to reset the password)."""

    email: EmailStr
    locale: MailLanguage | None = Field(default=None, description=_LOCALE_DESCRIPTION)


class ResetPasswordRequest(BaseModel):
    """Set a new password with the code from the reset e-mail."""

    email: EmailStr
    code: str = Field(
        pattern=RESET_CODE_PATTERN,
        description="The 6-digit code from the e-mail, or the long one (like abcde-fghij) sent to "
        "the previous address after a change, which also undoes the change",
    )
    new_password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=PASSWORD_MAX_LENGTH)


class RefreshRequest(BaseModel):
    """Exchange a refresh token for a new token pair (the old one is revoked)."""

    refresh_token: str = Field(min_length=1, max_length=2048)


class TokenPair(BaseModel):
    """Access and refresh tokens returned after login or refresh."""

    access_token: str
    refresh_token: str
    token_type: str = "bearer"  # noqa: S105  # OAuth2 token type, not a secret
    expires_in: int = Field(description="Access token lifetime in seconds")


class AccessTokenOut(BaseModel):
    """The web app's answer after login or refresh: the access token only. The refresh token is
    in an httpOnly cookie that scripts cannot read (ADR-0014)."""

    access_token: str
    token_type: str = "bearer"  # noqa: S105  # OAuth2 token type, not a secret
    expires_in: int = Field(description="Access token lifetime in seconds")


class LoginTokensOut(TokenPair):
    """A login that needs no second factor: the tokens, marked ``status: "ok"``."""

    status: Literal["ok"] = "ok"


class WebLoginTokensOut(AccessTokenOut):
    """A web login that needs no second factor; the refresh token is in the cookie."""

    status: Literal["ok"] = "ok"


class MfaRequiredOut(BaseModel):
    """The password (or reset code) was right; the second factor comes next. ``mfa_token`` goes
    to ``/auth/mfa`` (or ``/auth/web/mfa``, ``/auth/password/reset/mfa``) within ``expires_in``
    seconds; clients keep it in memory only."""

    status: Literal["mfa_required"] = "mfa_required"
    mfa_token: str
    methods: list[MfaMethod] = Field(default_factory=lambda: list(MfaMethod))
    expires_in: int = Field(description="Seconds the mfa_token stays valid")


LoginOut = Annotated[LoginTokensOut | MfaRequiredOut, Field(discriminator="status")]
WebLoginOut = Annotated[WebLoginTokensOut | MfaRequiredOut, Field(discriminator="status")]
ResetOut = Annotated[StatusOut | MfaRequiredOut, Field(discriminator="status")]


class MfaRequest(BaseModel):
    """The second step of a login or password reset."""

    mfa_token: str = Field(min_length=1, max_length=2048)
    method: MfaMethod
    code: str = Field(
        min_length=1,
        max_length=32,
        description="6 digits from the authenticator app, or a recovery code like abcde-fghij",
    )


class PasswordIn(BaseModel):
    """Confirm a sensitive change with the current password."""

    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)


class TotpCodeIn(BaseModel):
    """The first code from the authenticator app, which turns two-step login on."""

    code: str = Field(pattern=CODE_PATTERN, description="6 digits from the authenticator app")


class PasswordAndCodeIn(BaseModel):
    """The current password and a code from the authenticator app (or a recovery code)."""

    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)
    code: str = Field(min_length=1, max_length=32)


class TotpSetupOut(BaseModel):
    """The new secret for the authenticator app, as text and as an ``otpauth://`` link (the QR
    code). Shown once; it works only after ``/users/me/mfa/totp/confirm``."""

    secret: str
    otpauth_uri: str


class RecoveryCodesOut(BaseModel):
    """Ten one-time recovery codes, shown only this once."""

    recovery_codes: list[str]


class MfaTokenIn(BaseModel):
    """The ``mfa_token`` of a waiting login or reset step."""

    mfa_token: str = Field(min_length=1, max_length=2048)


class RecoveryPendingOut(BaseModel):
    """A recovery is open: from ``eligible_at`` a password reset with the e-mailed code alone
    removes two-step login, unless a login with the second factor or the owner cancels it."""

    status: Literal["recovery_pending"] = "recovery_pending"
    eligible_at: datetime


class BackupEmailIn(BaseModel):
    """Add or replace the backup address: the password, and a code from the app or a recovery
    code while two-step login is on."""

    email: EmailStr
    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)
    code: str | None = Field(
        default=None, max_length=32, description="Needed while two-step login is on"
    )


class PasswordAndOptionalCodeIn(BaseModel):
    """The current password, and a code from the app or a recovery code while two-step login is
    on."""

    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)
    code: str | None = Field(
        default=None, max_length=32, description="Needed while two-step login is on"
    )


class EmailChangeIn(BackupEmailIn):
    """Change the account's address: the password, and a code from the app or a recovery code
    while two-step login is on."""


class EmailCodeIn(BaseModel):
    """A 6-digit code from an e-mail."""

    code: str = Field(pattern=CODE_PATTERN, description="The 6-digit code from the e-mail")


class BackupEmailStatus(BaseModel):
    """The backup address, masked, and whether it is confirmed (only then does it get mail)."""

    address: str = Field(description="Masked, like a***@example.com")
    verified: bool


class RecoveryStatus(BaseModel):
    """An open recovery after a lost phone and lost recovery codes."""

    requested_at: datetime
    eligible_at: datetime = Field(
        description="From then a password reset with the e-mailed code removes two-step login"
    )


class MfaStatusOut(BaseModel):
    """Whether two-step login is on, how many recovery codes are left, the backup address and
    an open recovery."""

    totp: bool
    recovery_codes_left: int
    backup_email: BackupEmailStatus | None = None
    recovery: RecoveryStatus | None = None


class EmailChangeStatus(BaseModel):
    """A change of the account's address. Without ``undo_until`` it waits for the code sent to
    ``new_address``."""

    new_address: str = Field(description="Masked, like a***@example.com")
    undo_until: datetime | None = Field(
        default=None,
        description="Done: until then a password reset with the previous address brings that one "
        "back, and the address cannot be changed again",
    )


class UserOut(BaseModel):
    """Account data safe to return to its owner."""

    id: uuid.UUID
    email: EmailStr
    is_active: bool
    created_at: datetime
    email_change: EmailChangeStatus | None = None


class SessionOut(BaseModel):
    """One active login session shown in the device list."""

    id: uuid.UUID
    client_kind: ClientKind = Field(description=_CLIENT_KIND_DESCRIPTION)
    created_at: datetime = Field(description="The last login or refresh")
    expires_at: datetime
    is_current: bool


@dataclass(frozen=True, slots=True)
class CurrentUser:
    """The authenticated caller. Other modules depend on this, never on the User table."""

    id: uuid.UUID
    email: str
    session_id: uuid.UUID | None = None


class TwoFactorRecord(BaseModel):
    """Two-step login in the data export: whether it is on, never the secret or the codes."""

    totp: bool
    recovery_codes_left: int


class BackupEmailRecord(BaseModel):
    """The backup address in the data export."""

    email: str
    verified_at: datetime | None
    created_at: datetime


class EmailChangeRecord(BaseModel):
    """A change of the account's address in the data export: waiting for its code, or done and
    still reversible."""

    new_email: str
    requested_at: datetime
    old_email: str | None
    changed_at: datetime | None


class RecoveryRecord(BaseModel):
    """A recovery after a lost phone in the data export: its dates only."""

    requested_at: datetime
    eligible_at: datetime
    cancelled_at: datetime | None
    completed_at: datetime | None


class SessionRecord(BaseModel):
    """A login session in the data export, ended ones too while they are stored; never its tokens
    or their hashes."""

    client_kind: ClientKind = Field(description=_CLIENT_KIND_DESCRIPTION)
    first_used_at: datetime = Field(
        description="The login, or the earliest refresh still stored of a session older than that"
    )
    last_used_at: datetime = Field(description="The last login or refresh")
    expires_at: datetime
    ended_at: datetime | None


class AccountRecord(BaseModel):
    """The account for the data export: never the password hash, tokens, codes or 2FA
    secrets."""

    email: str
    created_at: datetime
    email_verified_at: datetime | None
    two_factor: TwoFactorRecord
    backup_email: BackupEmailRecord | None = None
    email_change: EmailChangeRecord | None = None
    mfa_recoveries: list[RecoveryRecord] = Field(default_factory=list)
    sessions: list[SessionRecord] = Field(default_factory=list)


class DeleteAccountIn(BaseModel):
    """Confirm account deletion with the current password."""

    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)
