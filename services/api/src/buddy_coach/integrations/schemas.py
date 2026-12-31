"""Public request/response models of the integrations module."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from buddy_coach.integrations.domain import (
    ConnectionStatus,
    DataKind,
    Provider,
    SyncOutcome,
    SyncTrigger,
)


class AutoSync(BaseModel):
    """How an account syncs by itself on this server: about every ``every_hours``, while the
    athlete used the app in the last ``active_days``."""

    every_hours: int
    active_days: int


class ProviderOut(BaseModel):
    """An account type: offered on this server (set up by the operator), its status, what it can
    bring in (``kinds``) and what the athlete imports (``imports``; all kinds when not
    connected). ``connected`` is true when the connection is usable (status connected or error);
    ``last_error`` is the error code of the newest sync when it failed. ``needs_permission``:
    chosen kinds the current sign-in does not cover, so the athlete must connect again.
    ``auto_sync``: null when this provider syncs only on request."""

    provider: Provider
    available: bool
    connected: bool
    status: ConnectionStatus
    last_sync_at: datetime | None
    last_error: str | None
    kinds: list[DataKind]
    imports: list[DataKind]
    needs_permission: list[DataKind] = Field(default_factory=list)
    auto_sync: AutoSync | None = None


class ImportsIn(BaseModel):
    """The data kinds to import from now on (an empty list pauses the connection)."""

    imports: list[DataKind] = Field(max_length=len(DataKind))


class SyncRunOut(BaseModel):
    """One sync: when, what started it, how it ended and how many records; never values."""

    model_config = ConfigDict(from_attributes=True)

    started_at: datetime
    trigger: SyncTrigger
    outcome: SyncOutcome
    created: int
    updated: int
    skipped: int
    error_code: str | None


class ConnectIn(BaseModel):
    """What the athlete chose before connecting. ``recovery``: sleep and recovery too, so that
    this sign-in asks for them. An account already connected keeps its own choice."""

    recovery: bool = False


class AuthorizeOut(BaseModel):
    """Where to send the browser to sign in at the provider."""

    authorize_url: str


class CallbackIn(BaseModel):
    """What the provider sent back to the web app's callback page."""

    code: str = Field(min_length=1, max_length=512)
    state: str = Field(min_length=1, max_length=2048)


class SyncOut(BaseModel):
    """Records brought in. ``synced`` is false when the last sync was under 10 minutes ago, or
    when the first sync right after connecting failed (the account is connected)."""

    synced: bool
    last_sync_at: datetime | None
    created: int
    updated: int
    skipped: int
    missing: list[DataKind] = Field(default_factory=list)
    """Chosen kinds that did not come in although the rest did; the next sync tries again."""


class ConnectionRecord(BaseModel):
    """A connected account for the data export: never its tokens or sync cursor."""

    provider: Provider
    created_at: datetime
    last_sync_at: datetime | None
    needs_reauth: bool
    provider_user_id: str | None
    """The account's id at the provider (Polar), kept to end the access on disconnect."""
    imports: list[DataKind]
    runs: list[SyncRunOut]


class WebhookAckOut(BaseModel):
    """Acknowledgement returned to valid provider webhooks (never leaks user existence)."""

    received: bool = True
