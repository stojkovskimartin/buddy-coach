"""Persistence for connections and their sync history."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import distinct_on, insert
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.integrations.domain import MAX_RUNS, RUN_RETENTION, Provider
from buddy_coach.integrations.models import Connection, OAuthState, SyncRun


class ConnectionRepository:
    """Data access for connections. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get(
        self, user_id: uuid.UUID, provider: Provider, *, lock: bool = False
    ) -> Connection | None:
        """The connection, locked until the transaction ends when ``lock`` is set (one sync and
        one token refresh at a time). ``keep`` does not wait for that lock."""
        query = select(Connection).where(
            Connection.user_id == user_id, Connection.provider == provider
        )
        if lock:  # read the row as it is now, not as an earlier read left it
            query = query.with_for_update(key_share=True).execution_options(populate_existing=True)
        return (await self._session.execute(query)).scalar_one_or_none()

    async def keep(self, connection_id: uuid.UUID) -> bool:
        """Whether the connection still exists; if so, it cannot be deleted until the transaction
        ends."""
        query = select(Connection.id).where(Connection.id == connection_id)
        query = query.with_for_update(read=True, key_share=True)
        return (await self._session.execute(query)).scalar_one_or_none() is not None

    async def list(self, user_id: uuid.UUID) -> Sequence[Connection]:
        """All connections of a user."""
        query = select(Connection).where(Connection.user_id == user_id)
        return (await self._session.execute(query)).scalars().all()

    async def by_provider_id(
        self, provider: Provider, provider_user_id: str
    ) -> Sequence[Connection]:
        """The usable (not needing re-auth) connections of this account at the provider, always in
        the same order, so that requests queueing for all of them never wait for each other."""
        query = (
            select(Connection)
            .where(
                Connection.provider == provider,
                Connection.provider_user_id == provider_user_id,
                Connection.needs_reauth.is_(False),
            )
            .order_by(Connection.user_id)
        )
        return (await self._session.execute(query)).scalars().all()

    async def with_tokens(
        self, providers: Sequence[Provider]
    ) -> Sequence[tuple[uuid.UUID, Provider]]:
        """User and provider of every usable connection of these providers, the ones tried
        longest ago first: a failed sync keeps ``last_sync_at`` but has its run."""
        last_run = (
            select(func.max(SyncRun.started_at))
            .where(SyncRun.connection_id == Connection.id)
            .scalar_subquery()
        )
        last_try = func.greatest(Connection.last_sync_at, last_run)  # ignores nulls
        query = (
            select(Connection.user_id, Connection.provider)
            .where(Connection.provider.in_(providers), Connection.needs_reauth.is_(False))
            .order_by(last_try.asc().nulls_first(), Connection.id)
        )
        return [(row.user_id, row.provider) for row in await self._session.execute(query)]

    def add(self, connection: Connection) -> None:
        """Stage a new connection."""
        self._session.add(connection)

    async def remove(self, connection: Connection) -> None:
        """Delete a connection."""
        await self._session.delete(connection)

    async def add_run(self, run: SyncRun, now: datetime) -> None:
        """Record a sync and drop the connection's runs past the retention (newest 50, 90 days)."""
        self._session.add(run)
        await self._session.flush()
        kept = (
            select(SyncRun.id)
            .where(SyncRun.connection_id == run.connection_id)
            .order_by(SyncRun.started_at.desc(), SyncRun.id)
            .limit(MAX_RUNS)
        )
        await self._session.execute(
            delete(SyncRun).where(
                SyncRun.connection_id == run.connection_id,
                (SyncRun.started_at < now - RUN_RETENTION) | SyncRun.id.not_in(kept),
            )
        )

    async def runs(self, connection_ids: Sequence[uuid.UUID]) -> Sequence[SyncRun]:
        """The runs of these connections, newest first."""
        query = (
            select(SyncRun)
            .where(SyncRun.connection_id.in_(connection_ids))
            .order_by(SyncRun.started_at.desc(), SyncRun.id)
        )
        return (await self._session.execute(query)).scalars().all()

    async def latest_runs(self, connection_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, SyncRun]:
        """The newest run of each of these connections."""
        query = (
            select(SyncRun)
            .where(SyncRun.connection_id.in_(connection_ids))
            .order_by(SyncRun.connection_id, SyncRun.started_at.desc(), SyncRun.id)
            .ext(distinct_on(SyncRun.connection_id))
        )
        return {r.connection_id: r for r in (await self._session.execute(query)).scalars()}

    async def put_state(
        self, user_id: uuid.UUID, provider: Provider, nonce_hash: str, expires_at: datetime
    ) -> None:
        """Store the pending OAuth state nonce hash, replacing any earlier one for this pair."""
        await self._session.execute(
            insert(OAuthState)
            .values(
                user_id=user_id, provider=provider, nonce_hash=nonce_hash, expires_at=expires_at
            )
            .on_conflict_do_update(
                index_elements=[OAuthState.user_id, OAuthState.provider],
                set_={"nonce_hash": nonce_hash, "expires_at": expires_at},
            )
        )

    async def consume_state(
        self, user_id: uuid.UUID, provider: Provider, nonce_hash: str, now: datetime
    ) -> bool:
        """Atomically consume a matching, unexpired OAuth state nonce hash."""
        result = await self._session.execute(
            delete(OAuthState)
            .where(
                OAuthState.user_id == user_id,
                OAuthState.provider == provider,
                OAuthState.nonce_hash == nonce_hash,
                OAuthState.expires_at >= now,
            )
            .returning(OAuthState.nonce_hash)
        )
        return result.scalar_one_or_none() is not None

    async def delete_state(self, user_id: uuid.UUID, provider: Provider) -> None:
        """Remove any pending OAuth state for this user and provider."""
        await self._session.execute(
            delete(OAuthState).where(OAuthState.user_id == user_id, OAuthState.provider == provider)
        )

    async def purge_expired_states(self, before: datetime) -> int:
        """Delete OAuth states expired before ``before``; returns how many."""
        result = await self._session.execute(
            delete(OAuthState).where(OAuthState.expires_at < before)
        )
        return int(getattr(result, "rowcount", 0) or 0)

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every connection and pending OAuth state of a user (sync runs cascade)."""
        await self._session.execute(delete(OAuthState).where(OAuthState.user_id == user_id))
        await self._session.execute(delete(Connection).where(Connection.user_id == user_id))
