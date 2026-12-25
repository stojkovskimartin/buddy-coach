"""Persistence for daily check-ins."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Sequence
from datetime import date

from sqlalchemy import Boolean, delete, func, literal_column, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.checkin.models import DailyCheckin
from buddy_coach.core.db import stream_rows


class CheckinRepository:
    """Data access for check-ins. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def upsert(
        self, user_id: uuid.UUID, day: date, values: dict[str, object]
    ) -> tuple[DailyCheckin, bool]:
        """Insert or replace the check-in of one day atomically; True when it was new."""
        statement = (
            insert(DailyCheckin)
            .values(user_id=user_id, day=day, **values)
            .on_conflict_do_update(
                index_elements=[DailyCheckin.user_id, DailyCheckin.day],
                set_={**values, "updated_at": func.now()},
            )
            # xmax is 0 for a freshly inserted row and set for an updated one (PostgreSQL).
            .returning(DailyCheckin, literal_column("xmax = 0", Boolean).label("inserted"))
        )
        result = await self._session.execute(
            statement, execution_options={"populate_existing": True}
        )
        row = result.one()
        checkin: DailyCheckin = row[0]
        return checkin, bool(row[1])

    async def get(self, user_id: uuid.UUID, day: date) -> DailyCheckin | None:
        """The check-in of one day."""
        return await self._session.get(DailyCheckin, (user_id, day))

    async def between(self, user_id: uuid.UUID, start: date, end: date) -> Sequence[DailyCheckin]:
        """Check-ins from ``start`` to ``end`` inclusive, newest first."""
        result = await self._session.execute(
            select(DailyCheckin)
            .where(
                DailyCheckin.user_id == user_id,
                DailyCheckin.day >= start,
                DailyCheckin.day <= end,
            )
            .order_by(DailyCheckin.day.desc())
        )
        return result.scalars().all()

    def stream_of(self, user_id: uuid.UUID) -> AsyncIterator[DailyCheckin]:
        """Every check-in of a user, oldest first (for the data export)."""
        return stream_rows(
            self._session,
            select(DailyCheckin).where(DailyCheckin.user_id == user_id).order_by(DailyCheckin.day),
        )

    async def sources(self, user_id: uuid.UUID) -> set[str]:
        """Every device named in the user's check-ins."""
        columns = (
            DailyCheckin.sleep_hours_source,
            DailyCheckin.hrv_source,
            DailyCheckin.resting_hr_source,
        )
        found = await self._session.execute(
            select(*columns).where(DailyCheckin.user_id == user_id).distinct()
        )
        return {source.value for row in found for source in row if source is not None}

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every check-in of a user."""
        await self._session.execute(delete(DailyCheckin).where(DailyCheckin.user_id == user_id))
