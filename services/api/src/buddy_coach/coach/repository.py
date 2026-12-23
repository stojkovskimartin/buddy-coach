"""Persistence for the conversation with the coach."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.coach.models import CoachTurn


class CoachTurnRepository:
    """Data access for coach turns. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def lock_user(self, user_id: uuid.UUID) -> None:
        """Hold a per-user lock until the transaction ends, so messages sent at the same moment
        get their places one after the other."""
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"coach:{user_id}"},
        )

    def add(self, turn: CoachTurn) -> None:
        """Stage a new turn."""
        self._session.add(turn)

    async def get(self, user_id: uuid.UUID, turn_id: uuid.UUID) -> CoachTurn | None:
        """A turn as it is in the database now, only if it belongs to the user."""
        result = await self._session.execute(
            select(CoachTurn)
            .where(CoachTurn.user_id == user_id, CoachTurn.id == turn_id)
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def last_position(self, user_id: uuid.UUID) -> int:
        """The newest turn's place, 0 for an empty conversation."""
        result = await self._session.execute(
            select(func.max(CoachTurn.position)).where(CoachTurn.user_id == user_id)
        )
        return result.scalar_one() or 0

    async def newest(
        self, user_id: uuid.UUID, since: datetime, limit: int, before: int | None = None
    ) -> Sequence[CoachTurn]:
        """The newest turns asked after ``since`` (placed before ``before``), newest first."""
        query = select(CoachTurn).where(CoachTurn.user_id == user_id, CoachTurn.asked_at > since)
        if before is not None:
            query = query.where(CoachTurn.position < before)
        result = await self._session.execute(query.order_by(CoachTurn.position.desc()).limit(limit))
        return result.scalars().all()

    async def set_reply(
        self,
        user_id: uuid.UUID,
        turn_id: uuid.UUID,
        *,
        agent: str,
        replied_at: datetime,
        reply_sealed: bytes,
    ) -> bool:
        """Store the answer unless there is one already; False then, or when the turn is gone."""
        result = await self._session.execute(
            update(CoachTurn)
            .where(
                CoachTurn.user_id == user_id,
                CoachTurn.id == turn_id,
                CoachTurn.replied_at.is_(None),
            )
            .values(agent=agent, replied_at=replied_at, reply_sealed=reply_sealed)
            .returning(CoachTurn.id)
        )
        return result.scalar_one_or_none() is not None

    async def rewrite_reply(
        self,
        user_id: uuid.UUID,
        turn_id: uuid.UUID,
        *,
        agent: str,
        replied_at: datetime,
        reply_sealed: bytes,
    ) -> None:
        """Replace the sealed answer (its red flag was released)."""
        await self._session.execute(
            update(CoachTurn)
            .where(CoachTurn.user_id == user_id, CoachTurn.id == turn_id)
            .values(agent=agent, replied_at=replied_at, reply_sealed=reply_sealed)
        )

    async def user_ids(self) -> Sequence[uuid.UUID]:
        """Every user with a stored conversation."""
        result = await self._session.execute(select(CoachTurn.user_id).distinct())
        return result.scalars().all()

    async def locked_batch(self, user_id: uuid.UUID, after: int, limit: int) -> Sequence[CoachTurn]:
        """The next turns after a place, as they are now, locked for update."""
        result = await self._session.execute(
            select(CoachTurn)
            .where(CoachTurn.user_id == user_id, CoachTurn.position > after)
            .order_by(CoachTurn.position)
            .limit(limit)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalars().all()

    async def all_of(self, user_id: uuid.UUID) -> Sequence[CoachTurn]:
        """Every turn of a user, oldest first (for the data export)."""
        result = await self._session.execute(
            select(CoachTurn).where(CoachTurn.user_id == user_id).order_by(CoachTurn.position)
        )
        return result.scalars().all()

    async def drop_up_to(self, user_id: uuid.UUID, position: int) -> None:
        """Delete a user's turns up to a place (the oldest ones)."""
        await self._session.execute(
            delete(CoachTurn).where(CoachTurn.user_id == user_id, CoachTurn.position <= position)
        )

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every turn of a user."""
        await self._session.execute(delete(CoachTurn).where(CoachTurn.user_id == user_id))

    async def drop_asked_until(self, until: datetime) -> int:
        """Delete every user's turns asked at ``until`` or before; returns how many."""
        result = await self._session.execute(
            delete(CoachTurn).where(CoachTurn.asked_at <= until).returning(CoachTurn.id)
        )
        return len(result.scalars().all())
