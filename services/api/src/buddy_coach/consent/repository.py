"""Persistence for consent decisions."""

from __future__ import annotations

import uuid
from collections.abc import Sequence

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.consent.models import ConsentRecord


class ConsentRepository:
    """Data access for consent records. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    def add(self, record: ConsentRecord) -> None:
        """Stage a new decision."""
        self._session.add(record)

    async def latest(self, user_id: uuid.UUID, purpose: ConsentPurpose) -> ConsentRecord | None:
        """The newest decision for one purpose."""
        result = await self._session.execute(
            select(ConsentRecord)
            .where(ConsentRecord.user_id == user_id, ConsentRecord.purpose == purpose)
            .order_by(ConsentRecord.id.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def latest_per_purpose(self, user_id: uuid.UUID) -> dict[ConsentPurpose, ConsentRecord]:
        """The newest decision for every purpose the user has decided on (a user has a handful
        of rows, so they are read in full)."""
        return {row.purpose: row for row in await self.all_of(user_id)}  # oldest first: last wins

    async def all_of(self, user_id: uuid.UUID) -> Sequence[ConsentRecord]:
        """Every decision of a user, oldest first (for the data export)."""
        result = await self._session.execute(
            select(ConsentRecord).where(ConsentRecord.user_id == user_id).order_by(ConsentRecord.id)
        )
        return result.scalars().all()

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every decision of a user."""
        await self._session.execute(delete(ConsentRecord).where(ConsentRecord.user_id == user_id))
