"""Tables owned by the integrations module (no foreign keys to other modules, ADR-0002)."""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    ARRAY,
    BigInteger,
    Boolean,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.core.db import Base, TimestampMixin
from buddy_coach.integrations.domain import Provider, SyncOutcome, SyncTrigger


def _text_enum(cls: type[StrEnum], name: str, length: int) -> Enum:
    return Enum(
        cls,
        name=name,
        native_enum=False,
        length=length,
        values_callable=lambda c: [str(m.value) for m in c],
    )


class Connection(TimestampMixin, Base):
    """A connected account. Tokens are stored encrypted (Fernet); ``cursor`` is the provider's
    "changed since" mark of the last complete sync. ``needs_reauth``: the provider refused the
    tokens (they are blanked) until the athlete connects again. ``excluded_kinds``: data kinds the
    athlete switched off; ``opted_in_kinds``: kinds that are off until switched on.
    ``recent_kinds``: kinds read by the last sync and those less than 10 minutes before it.
    ``recovery_granted``: this sign-in covers sleep and recovery. ``provider_user_id``: the
    account's id at the provider, where revoking needs it (Polar, Withings)."""

    __tablename__ = "integrations_connections"
    __table_args__ = (
        UniqueConstraint("user_id", "provider", name="uq_integrations_connections_user_provider"),
        # Webhooks look accounts up by the provider's user id.
        Index("ix_integrations_connections_provider_user", "provider", "provider_user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    provider: Mapped[Provider] = mapped_column(_text_enum(Provider, "integration_provider", 32))
    access_token: Mapped[str] = mapped_column(Text, nullable=False)
    refresh_token: Mapped[str] = mapped_column(Text, nullable=False)
    access_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    cursor: Mapped[int | None] = mapped_column(BigInteger)
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    needs_reauth: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    excluded_kinds: Mapped[list[str]] = mapped_column(
        ARRAY(String(16)), nullable=False, default=list, server_default=text("'{}'")
    )
    provider_user_id: Mapped[str | None] = mapped_column(String(64))
    opted_in_kinds: Mapped[list[str]] = mapped_column(
        ARRAY(String(16)), nullable=False, default=list, server_default=text("'{}'")
    )
    recent_kinds: Mapped[list[str]] = mapped_column(
        ARRAY(String(16)), nullable=False, default=list, server_default=text("'{}'")
    )
    recovery_granted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )


class SyncRun(Base):
    """One sync of a connection: counts and an error code only, never values (ADR-0015)."""

    __tablename__ = "integrations_sync_runs"
    __table_args__ = (
        Index("ix_integrations_sync_runs_connection_started", "connection_id", "started_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    connection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("integrations_connections.id", ondelete="CASCADE"), nullable=False
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    trigger: Mapped[SyncTrigger] = mapped_column(_text_enum(SyncTrigger, "sync_trigger", 8))
    outcome: Mapped[SyncOutcome] = mapped_column(_text_enum(SyncOutcome, "sync_outcome", 8))
    created: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    skipped: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_code: Mapped[str | None] = mapped_column(String(32))


class OAuthState(Base):
    """The pending OAuth sign-in state for one user and provider (no FK to identity, ADR-0002).

    At most one active sign-in exists per ``(user_id, provider)`` so repeated ``/connect`` calls
    cannot grow the table. Only the SHA-256 hash of the state's random nonce is stored, and the
    callback deletes it atomically before exchanging the code.
    """

    __tablename__ = "integrations_oauth_states"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    provider: Mapped[Provider] = mapped_column(
        _text_enum(Provider, "integration_provider", 32), primary_key=True
    )
    nonce_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
