"""The automatic sync of connected accounts (ADR-0029): one run over every account that is due.

Started by a timer through ``python -m buddy_coach.maintenance sync-accounts``. A database lock
lets only one run work at a time; it goes away with the process, so a crash blocks nothing. The
accounts are read one after the other with a pause in between, each in its own session, so one
that fails never stops the others. The state is in the connections and their sync history: a run
that is cut off is continued by the next one. Only counts leave this module, and the type of an
error on our side.
"""

from __future__ import annotations

import asyncio
import logging
from collections import Counter
from collections.abc import Awaitable, Callable, Mapping
from datetime import timedelta

from sqlalchemy import text

from buddy_coach.consent.service import ConsentService
from buddy_coach.core.config import Settings
from buddy_coach.core.db import Database
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import DomainError
from buddy_coach.core.events import InProcessEventBus
from buddy_coach.identity.service import IdentityService
from buddy_coach.integrations.clients import ProviderClient
from buddy_coach.integrations.deps import build_integrations_service
from buddy_coach.integrations.domain import Provider, ProviderBusyError

logger = logging.getLogger(__name__)

LOCK = "integrations:auto-sync"
RUN_LIMIT = timedelta(minutes=20)
"""No further account is started after this; the next run goes on with the ones left."""
PAUSE_SECONDS = 5.0
"""Between two accounts. An account usually takes at most 4 requests, so a run stays under 50 a
minute (WHOOP allows 100 a minute per app, Withings 120)."""

SYNCED = "synced"
NOT_DUE = "not_due"
LEFT = "left"
INTERNAL_ERROR = "internal_error"


async def sync_due_accounts(
    settings: Settings,
    database: Database,
    clients: Mapping[Provider, ProviderClient],
    now: Clock,
    pause: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> Counter[str] | None:
    """Sync every account that is due; None when another run is still at work. Counts accounts:
    ``synced``, ``not_due`` (or not allowed), ``left`` for the next run (out of time, or the
    provider asked for fewer requests) and one per error code."""
    async with database.engine.connect() as connection:
        lock = await connection.execution_options(isolation_level="AUTOCOMMIT")
        key = {"key": LOCK}
        if not await lock.scalar(
            text("SELECT pg_try_advisory_lock(hashtextextended(:key, 0))"), key
        ):
            return None
        try:
            return await _sync_all(settings, database, clients, now, pause)
        finally:
            await lock.execute(text("SELECT pg_advisory_unlock(hashtextextended(:key, 0))"), key)


async def _sync_all(
    settings: Settings,
    database: Database,
    clients: Mapping[Provider, ProviderClient],
    now: Clock,
    pause: Callable[[float], Awaitable[None]],
) -> Counter[str]:
    counts: Counter[str] = Counter()
    busy: set[Provider] = set()
    deadline = now() + RUN_LIMIT
    events = InProcessEventBus()
    async with database.session_factory() as session:
        candidates = await build_integrations_service(
            session, events, now, settings, clients, ConsentService(session, now=now)
        ).auto_candidates()
    for user_id, provider in candidates:
        if provider in busy or now() >= deadline:
            counts[LEFT] += 1
            continue
        try:
            async with database.session_factory() as session:
                service = build_integrations_service(
                    session, events, now, settings, clients, ConsentService(session, now=now)
                )
                last_seen = await IdentityService(session, settings, events).last_seen(user_id)
                if not await service.sync_if_due(user_id, provider, last_seen):
                    counts[NOT_DUE] += 1
                    continue
            counts[SYNCED] += 1
        except DomainError as exc:  # in the account's history; the next account goes on
            counts[exc.code] += 1
            if isinstance(exc, ProviderBusyError):
                busy.add(provider)
        except Exception as exc:  # never its text: it may hold data of the account
            counts[INTERNAL_ERROR] += 1
            logger.error("auto_sync_failed", extra={"error": type(exc).__name__})
        await pause(PAUSE_SECONDS)
    return counts
