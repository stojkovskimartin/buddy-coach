"""Persistence for the food diary."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Sequence
from datetime import date

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.db import stream_rows
from buddy_coach.meals.models import MealEntry


class MealRepository:
    """Data access for diary entries. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    def add(self, entry: MealEntry) -> None:
        """Stage a new entry."""
        self._session.add(entry)

    async def lock_user(self, user_id: uuid.UUID) -> None:
        """Serialise adding food of one user until the transaction ends, so the same request sent
        twice, or the same meal copied in two tabs, is stored once."""
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"meals_entries:{user_id}"},
        )

    async def by_ids(self, user_id: uuid.UUID, ids: Sequence[uuid.UUID]) -> Sequence[MealEntry]:
        """Those of the entries that exist and belong to the user, in the order eaten."""
        result = await self._session.execute(
            select(MealEntry)
            .where(MealEntry.user_id == user_id, MealEntry.id.in_(ids))
            .order_by(MealEntry.eaten_at, MealEntry.created_at, MealEntry.id)
        )
        return result.scalars().all()

    async def remove_all(self, user_id: uuid.UUID, ids: Sequence[uuid.UUID]) -> None:
        """Delete those of the entries that belong to the user."""
        await self._session.execute(
            delete(MealEntry).where(MealEntry.user_id == user_id, MealEntry.id.in_(ids))
        )

    async def get(self, user_id: uuid.UUID, entry_id: uuid.UUID) -> MealEntry | None:
        """An entry, only if it belongs to the user, locked for update until the transaction
        ends: concurrent edits run one after the other, each on the row the one before left."""
        result = await self._session.execute(
            select(MealEntry)
            .where(MealEntry.id == entry_id, MealEntry.user_id == user_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def remove(self, entry: MealEntry) -> None:
        """Delete an entry."""
        await self._session.execute(delete(MealEntry).where(MealEntry.id == entry.id))

    async def of_day(self, user_id: uuid.UUID, day: date) -> Sequence[MealEntry]:
        """Entries of one day in the order eaten."""
        result = await self._session.execute(
            select(MealEntry)
            .where(MealEntry.user_id == user_id, MealEntry.day == day)
            .order_by(MealEntry.eaten_at, MealEntry.created_at, MealEntry.id)
        )
        return result.scalars().all()

    async def latest(self, user_id: uuid.UUID, since: date, limit: int) -> Sequence[MealEntry]:
        """The entries added last on days from ``since``, newest first."""
        result = await self._session.execute(
            select(MealEntry)
            .where(MealEntry.user_id == user_id, MealEntry.day >= since)
            .order_by(MealEntry.created_at.desc(), MealEntry.id)
            .limit(limit)
        )
        return result.scalars().all()

    async def daily_totals(
        self, user_id: uuid.UUID, start: date, end: date
    ) -> list[tuple[date, float, float, float, float]]:
        """(day, kcal, protein, carbs, fat) per day with entries, summed in the database."""
        result = await self._session.execute(
            select(
                MealEntry.day,
                func.sum(MealEntry.kcal),
                func.sum(MealEntry.protein_g),
                func.sum(MealEntry.carbs_g),
                func.sum(MealEntry.fat_g),
            )
            .where(MealEntry.user_id == user_id, MealEntry.day >= start, MealEntry.day <= end)
            .group_by(MealEntry.day)
            .order_by(MealEntry.day)
        )
        return [(d, float(k), float(p), float(c), float(f)) for d, k, p, c, f in result.all()]

    def stream_of(self, user_id: uuid.UUID) -> AsyncIterator[MealEntry]:
        """Every diary entry of a user, oldest first (for the data export)."""
        return stream_rows(
            self._session,
            select(MealEntry)
            .where(MealEntry.user_id == user_id)
            .order_by(MealEntry.eaten_at, MealEntry.id),
        )

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every diary entry of a user."""
        await self._session.execute(delete(MealEntry).where(MealEntry.user_id == user_id))
