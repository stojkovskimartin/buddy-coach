"""What every provider client offers the integrations service."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol

from buddy_coach.body.schemas import ImportedWeight
from buddy_coach.recovery.domain import Night
from buddy_coach.workouts.schemas import ImportedWorkout


@dataclass(frozen=True, slots=True)
class Tokens:
    """A fresh token pair. Providers rotate the refresh token on every refresh."""

    access_token: str
    refresh_token: str
    expires_at: datetime
    provider_user_id: str | None = None
    """The account's id at the provider, kept where revoking needs it (Polar)."""
    scopes: frozenset[str] | None = None
    """What the athlete allowed, where the provider says so."""


@dataclass(frozen=True, slots=True)
class Pulled:
    """Data from one sync and the cursor to continue from next time."""

    cursor: int | None
    skipped: int = 0
    """Records left out by the client (unusable data)."""
    weights: list[ImportedWeight] = field(default_factory=list)
    workouts: list[ImportedWorkout] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class PulledNights:
    """Every night the provider has since ``since``; unusable ones are counted."""

    since: datetime
    nights: list[Night]
    skipped: int = 0


class ProviderClient(Protocol):
    """OAuth and data access of one provider. Codes, tokens and responses are never logged."""

    revoke_needs_token: bool
    """Whether ``revoke`` needs a valid access token (False: the provider user id is enough)."""

    recovery_scopes: frozenset[str]
    """Scopes that reading sleep and recovery needs beyond the usual ones (empty: none)."""

    def authorize_url(self, state: str, *, recovery: bool = False) -> str:
        """The provider's consent page, asking for sleep and recovery only when wanted."""
        ...

    async def exchange(self, code: str, now: datetime) -> Tokens:
        """Trade the one-time code for tokens."""
        ...

    async def refresh(self, refresh_token: str, now: datetime) -> Tokens:
        """A new token pair."""
        ...

    async def pull(self, access_token: str, now: datetime, cursor: int | None) -> Pulled:
        """Everything new since ``cursor`` (None: the first sync)."""
        ...

    async def pull_recovery(self, access_token: str, now: datetime) -> PulledNights:
        """The nights of the last ``RECOVERY_WINDOW``. ``RecoveryNotAllowedError`` when this
        sign-in does not cover them."""
        ...

    async def revoke(self, access_token: str, provider_user_id: str | None) -> None:
        """End Buddy Coach's access at the provider on disconnect, where it offers that."""
        ...
