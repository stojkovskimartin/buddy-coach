"""Persistence for device recovery values."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date
from typing import cast

from sqlalchemy import CursorResult, delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.recovery.domain import RecoverySource
from buddy_coach.recovery.models import RecoveryDay


class RecoveryRepository:
    """Data access for recovery days. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def lock_user(self, user_id: uuid.UUID) -> None:
        """One import at a time per user, so two never insert the same day."""
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"recovery_days:{user_id}"},
        )

    async def of_source(
        self, user_id: uuid.UUID, source: RecoverySource, start: date
    ) -> dict[date, RecoveryDay]:
        """A source's rows from ``start`` on, as they are now."""
        result = await self._session.execute(
            select(RecoveryDay)
            .where(
                RecoveryDay.user_id == user_id,
                RecoveryDay.source == source,
                RecoveryDay.day >= start,
            )
            .execution_options(populate_existing=True)
        )
        return {row.day: row for row in result.scalars()}

    async def on(self, user_id: uuid.UUID, day: date) -> Sequence[RecoveryDay]:
        """Every source's row of one day."""
        result = await self._session.execute(
            select(RecoveryDay).where(RecoveryDay.user_id == user_id, RecoveryDay.day == day)
        )
        return result.scalars().all()

    async def sources(self, user_id: uuid.UUID) -> set[str]:
        """The sources the user has values from."""
        found = await self._session.execute(
            select(RecoveryDay.source).where(RecoveryDay.user_id == user_id).distinct()
        )
        return {source.value for source in found.scalars()}

    def add(self, row: RecoveryDay) -> None:
        """Stage a new row."""
        self._session.add(row)

    async def remove(self, row: RecoveryDay) -> None:
        """Delete a row."""
        await self._session.delete(row)

    async def all_of(self, user_id: uuid.UUID) -> Sequence[RecoveryDay]:
        """Every row of a user, oldest first (for the data export)."""
        result = await self._session.execute(
            select(RecoveryDay)
            .where(RecoveryDay.user_id == user_id)
            .order_by(RecoveryDay.day, RecoveryDay.source)
        )
        return result.scalars().all()

    async def forget(self, user_id: uuid.UUID, source: RecoverySource) -> None:
        """Delete a source's rows of a user."""
        await self._session.execute(
            delete(RecoveryDay).where(RecoveryDay.user_id == user_id, RecoveryDay.source == source)
        )

    async def delete_before(self, day: date) -> int:
        """Delete every user's rows before ``day``; returns how many."""
        result = await self._session.execute(delete(RecoveryDay).where(RecoveryDay.day < day))
        return cast("CursorResult[object]", result).rowcount

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every row of a user."""
        await self._session.execute(delete(RecoveryDay).where(RecoveryDay.user_id == user_id))
