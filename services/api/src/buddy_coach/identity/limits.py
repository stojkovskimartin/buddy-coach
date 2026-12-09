"""Attempt limits per IP address and per account, counted in PostgreSQL (ADR-0011).

Each key (action plus IP address or account) counts attempts in fixed windows. Keys are stored
as an HMAC with a key derived from the server secret, never as addresses or e-mails. Over the
limit, the request fails with 429 ``too_many_attempts`` and ``Retry-After`` until the window
ends: a wait, never a lockout.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.config import Settings
from buddy_coach.core.errors import TooManyAttemptsError
from buddy_coach.core.security import derived_key, keyed_hash
from buddy_coach.identity.domain import (
    DAILY_ACCOUNT_LIMITS,
    DAILY_COUNTS_FAILURES_ONLY,
    LIMITS,
    AttemptAction,
    Limit,
)
from buddy_coach.identity.repository import IdentityRepository

KEY_LABEL = "buddy-coach/attempt-limits/v1"
_EPOCH = datetime(2000, 1, 1, tzinfo=UTC)


def window_start(now: datetime, limit: Limit) -> datetime:
    """The start of the fixed window ``now`` falls in."""
    seconds = int(limit.window.total_seconds())
    elapsed = int((now - _EPOCH).total_seconds())
    return _EPOCH + (limit.window * (elapsed // seconds))


class AttemptLimiter:
    """Counts an attempt and refuses it when a limit is reached. Commits the count itself, so a
    request that fails afterwards (a wrong password) still counts."""

    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._session = session
        self._repo = IdentityRepository(session)
        self._settings = settings
        self._key = derived_key(settings, KEY_LABEL)
        self._now = now

    async def check(self, action: AttemptAction, ip: str, account: str | None) -> None:
        """Count one attempt for the IP address and (if known) the account; raise
        TooManyAttemptsError when either is over its limit."""
        if not self._settings.attempt_limits:
            return
        per_ip, per_account = LIMITS[action]
        keys = [(f"{action}|ip|{ip}", per_ip)]
        daily = DAILY_ACCOUNT_LIMITS.get(action) if account else None
        if account:
            keys.append((f"{action}|account|{account}", per_account))
            if daily and action not in DAILY_COUNTS_FAILURES_ONLY:
                keys.append((f"{action}|account-day|{account}", daily))
        now = self._now()
        wait = 0
        for key, limit in keys:
            start = window_start(now, limit)
            count = await self._repo.count_attempt(keyed_hash(self._key, key), start)
            if count > limit.count:
                wait = max(wait, int((start + limit.window - now).total_seconds()) + 1)
        if daily and account and action in DAILY_COUNTS_FAILURES_ONLY:
            # Only read here: ``record_failure`` adds to it after a wrong code.
            start = window_start(now, daily)
            failures = await self._repo.attempt_count(
                keyed_hash(self._key, f"{action}|account-day|{account}"), start
            )
            if failures >= daily.count:
                wait = max(wait, int((start + daily.window - now).total_seconds()) + 1)
        await self._session.commit()
        if wait:
            raise TooManyAttemptsError(wait)

    async def record_failure(self, action: AttemptAction, account: str | None) -> None:
        """Count one failed attempt in the account's daily window of an action whose daily
        limit counts failures only (``DAILY_COUNTS_FAILURES_ONLY``). Commits."""
        daily = DAILY_ACCOUNT_LIMITS.get(action)
        if not self._settings.attempt_limits or not account or daily is None:
            return
        key = keyed_hash(self._key, f"{action}|account-day|{account}")
        await self._repo.count_attempt(key, window_start(self._now(), daily))
        await self._session.commit()
