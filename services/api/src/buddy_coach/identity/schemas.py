"""Public request/response models of the identity module."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from buddy_coach.identity.domain import CODE_DIGITS

PASSWORD_MIN_LENGTH = 10
PASSWORD_MAX_LENGTH = 128
CODE_PATTERN = rf"^\s*[0-9]{{{CODE_DIGITS}}}\s*$"

MailLanguage = Literal["en", "mk"]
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
    code: str = Field(pattern=CODE_PATTERN, description="The 6-digit code from the e-mail")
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


class UserOut(BaseModel):
    """Account data safe to return to its owner."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: EmailStr
    is_active: bool
    created_at: datetime


@dataclass(frozen=True, slots=True)
class CurrentUser:
    """The authenticated caller. Other modules depend on this, never on the User table."""

    id: uuid.UUID
    email: str


class AccountRecord(BaseModel):
    """The account for the data export: never the password hash or tokens."""

    model_config = ConfigDict(from_attributes=True)

    email: str
    created_at: datetime
    email_verified_at: datetime | None


class DeleteAccountIn(BaseModel):
    """Confirm account deletion with the current password."""

    password: str = Field(min_length=1, max_length=PASSWORD_MAX_LENGTH)
