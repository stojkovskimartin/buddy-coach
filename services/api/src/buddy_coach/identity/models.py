"""Tables owned by the identity module."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.core.db import Base, TimestampMixin


class User(TimestampMixin, Base):
    """A registered account."""

    __tablename__ = "identity_users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Set when the owner proves the address (a code); login needs it.
    email_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class RefreshToken(Base):
    """An issued refresh token, stored by the hash of its id so it can be revoked and rotated."""

    __tablename__ = "identity_refresh_tokens"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # The login session: the id of the login's first token, copied to every token that replaces it.
    session_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, server_default=text("gen_random_uuid()"), nullable=False
    )
    jti_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    client_kind: Mapped[str] = mapped_column(String(16), server_default="app", nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # "rotated" (replaced by a newer token), "superseded" (unused child replaced after a lost
    # refresh answer, ADR-0031), "logout", "revoked" (logged out remotely from the device list),
    # "reuse" (family revoked after theft) or "deleted" (the account is being deleted).
    revoked_reason: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # The rotated token this token replaced; used to tell an unused successor from a used one.
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("identity_refresh_tokens.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )


class EmailCode(Base):
    """The active code e-mailed to a user for one purpose (verify, reset), stored as an HMAC."""

    __tablename__ = "identity_email_codes"
    __table_args__ = (UniqueConstraint("user_id", "purpose"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), nullable=False
    )
    purpose: Mapped[str] = mapped_column(String(8), nullable=False)
    code_hmac: Mapped[str] = mapped_column(String(64), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AttemptWindow(Base):
    """Attempts of one key (an action plus an IP address or account, as an HMAC) in one fixed
    window. Neither addresses nor e-mails are stored."""

    __tablename__ = "identity_rate_limits"

    key_hmac: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), primary_key=True, index=True
    )
    count: Mapped[int] = mapped_column(Integer, nullable=False)


class TotpFactor(Base):
    """A user's authenticator-app secret, sealed with AES-256-GCM under a key derived from the
    media key (bound to the user's id). The account has two-step login once ``confirmed_at`` is
    set; before that it is an enrolment waiting for its first code."""

    __tablename__ = "identity_totp"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), primary_key=True
    )
    secret_sealed: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # The newest 30-second step whose code was accepted: that step and older ones are refused.
    last_used_step: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class RecoveryCode(Base):
    """One unused recovery code, stored as a keyed HMAC; deleted when used."""

    __tablename__ = "identity_recovery_codes"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    code_hmac: Mapped[str] = mapped_column(String(64), nullable=False)
    # The media key the HMAC was made with (ADR-0020): it cannot be redone without the code.
    key_id: Mapped[int] = mapped_column(SmallInteger, server_default="1", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class MfaChallenge(Base):
    """A login or password reset waiting for the second factor, keyed by the hash of its token's
    id. Single use; burned after 5 wrong codes; a reset keeps the new password's hash here."""

    __tablename__ = "identity_mfa_challenges"

    jti_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    purpose: Mapped[str] = mapped_column(String(8), nullable=False)
    new_password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class BackupEmail(Base):
    """A second address for security notices and reset codes (ADR-0018); never a login name and
    never a second factor. It gets mail only once ``verified_at`` is set."""

    __tablename__ = "identity_backup_emails"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), primary_key=True
    )
    # Not unique: another account may use the same address (nothing is looked up by it).
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class EmailChange(Base):
    """A change of the account's address (ADR-0037), at most one per account. Until the code sent
    to ``new_email`` is entered it only waits, without ``old_email`` and ``changed_at``. Afterwards
    ``old_email`` stays reserved for the account for ``EMAIL_UNDO_WINDOW``."""

    __tablename__ = "identity_email_changes"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), primary_key=True
    )
    new_email: Mapped[str] = mapped_column(String(320), nullable=False)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # Not unique: a row past its window may still wait for the clean-up.
    old_email: Mapped[str | None] = mapped_column(String(320), index=True, nullable=True)
    changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class MfaRecovery(Base):
    """A recovery after losing the phone and the recovery codes: from ``eligible_at`` a password
    reset with the e-mailed code alone removes two-step login (ADR-0018). At most one is open
    (neither cancelled nor completed) per account; closed ones stay for the export."""

    __tablename__ = "identity_mfa_recoveries"
    __table_args__ = (
        Index(
            "uq_identity_mfa_recoveries_one_open",
            "user_id",
            unique=True,
            postgresql_where=text("cancelled_at IS NULL AND completed_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("identity_users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    eligible_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
