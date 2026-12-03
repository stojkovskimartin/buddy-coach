"""Persistence for photo records."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.media.domain import PhotoKind
from buddy_coach.media.models import Photo


class PhotoRepository:
    """Data access for photo records. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    def add(self, photo: Photo) -> None:
        """Stage a new photo record."""
        self._session.add(photo)

    async def get(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> Photo | None:
        """A photo, only if it belongs to the user."""
        result = await self._session.execute(
            select(Photo).where(Photo.id == photo_id, Photo.user_id == user_id)
        )
        return result.scalar_one_or_none()

    async def remove(self, photos: Sequence[Photo]) -> None:
        """Delete photo records."""
        if photos:
            await self._session.execute(delete(Photo).where(Photo.id.in_([p.id for p in photos])))

    async def of_kind(self, user_id: uuid.UUID, kind: PhotoKind) -> Sequence[Photo]:
        """All photos of one kind (e.g. the current avatar)."""
        result = await self._session.execute(
            select(Photo).where(Photo.user_id == user_id, Photo.kind == kind)
        )
        return result.scalars().all()

    async def lock_user(self, user_id: uuid.UUID) -> None:
        """Hold a per-user lock until the transaction ends, so two uploads of one user count and
        add their photos one after the other."""
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtext(:user_id))"), {"user_id": str(user_id)}
        )

    async def count_of_kind(self, user_id: uuid.UUID, kind: PhotoKind, day: date) -> int:
        """How many photos of one kind the user has for one day."""
        query = (
            select(func.count())
            .select_from(Photo)
            .where(Photo.user_id == user_id, Photo.kind == kind, Photo.day == day)
        )
        return (await self._session.execute(query)).scalar_one()

    async def count_kept(self, user_id: uuid.UUID, meals_since: date) -> int:
        """How many photos the user keeps: meal photos of days before ``meals_since`` are past
        the retention period (removed on the next upload or night) and do not count."""
        query = (
            select(func.count())
            .select_from(Photo)
            .where(
                Photo.user_id == user_id,
                (Photo.kind != PhotoKind.MEAL) | (Photo.day >= meals_since),
            )
        )
        return (await self._session.execute(query)).scalar_one()

    async def expired_meals(self, user_id: uuid.UUID, before: date) -> Sequence[Photo]:
        """Meal photos of days before ``before``."""
        result = await self._session.execute(
            select(Photo).where(
                Photo.user_id == user_id, Photo.kind == PhotoKind.MEAL, Photo.day < before
            )
        )
        return result.scalars().all()

    async def owners_of_meals_before(self, before: date) -> Sequence[uuid.UUID]:
        """Ids of users with meal photos of days before ``before``."""
        result = await self._session.execute(
            select(Photo.user_id).where(Photo.kind == PhotoKind.MEAL, Photo.day < before).distinct()
        )
        return result.scalars().all()

    async def between(
        self, user_id: uuid.UUID, kind: PhotoKind | None, start: date, end: date
    ) -> Sequence[Photo]:
        """Photos from ``start`` to ``end`` inclusive, newest first."""
        query = select(Photo).where(Photo.user_id == user_id, Photo.day >= start, Photo.day <= end)
        if kind is not None:
            query = query.where(Photo.kind == kind)
        result = await self._session.execute(query.order_by(Photo.created_at.desc(), Photo.id))
        return result.scalars().all()

    async def all_of(self, user_id: uuid.UUID) -> Sequence[Photo]:
        """Every photo record of a user, oldest first (for the data export)."""
        result = await self._session.execute(
            select(Photo)
            .where(Photo.user_id == user_id)
            .order_by(Photo.day, Photo.created_at, Photo.id)
        )
        return result.scalars().all()

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every photo record of a user."""
        await self._session.execute(delete(Photo).where(Photo.user_id == user_id))
