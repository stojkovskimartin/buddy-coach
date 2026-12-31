"""Persistence for workouts."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Sequence
from datetime import date, datetime

from sqlalchemy import delete, func, select, text, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.db import stream_rows
from buddy_coach.workouts.domain import WorkoutSource
from buddy_coach.workouts.models import Workout
from buddy_coach.workouts.schemas import ActivityFileWorkout


class WorkoutRepository:
    """Data access for workouts. Callers own the transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def lock_user(self, user_id: uuid.UUID) -> None:
        """Serialise imports of one user until the transaction ends.

        Row locks cannot cover workouts that do not exist yet: without this, two syncs of the
        same new workout would both insert and one would fail on the unique constraint.
        """
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"workouts_import:{user_id}"},
        )

    async def by_source_ids(
        self, user_id: uuid.UUID, keys: Sequence[tuple[WorkoutSource, str]]
    ) -> dict[tuple[WorkoutSource, str], Workout]:
        """Existing workouts of a user for (source, external_id) keys, locked for update.

        Deleted ones are included, so an import can tell them apart from new ones."""
        if not keys:
            return {}
        result = await self._session.execute(
            select(Workout)
            .where(
                Workout.user_id == user_id,
                tuple_(Workout.source, Workout.external_id).in_(list(keys)),
            )
            .with_for_update()
        )
        return {(w.source, w.external_id): w for w in result.scalars()}

    async def by_former_id(self, user_id: uuid.UUID, data: ActivityFileWorkout) -> Workout | None:
        """The stored workout of a file's activity (same place in the file, start and activity)
        under its former id, locked for update; of several the oldest that is not deleted."""
        result = await self._session.execute(
            select(Workout)
            .where(
                Workout.user_id == user_id,
                Workout.source == data.source,
                Workout.external_id.like(data.former_id_like),
                Workout.started_at == data.former_start,
                Workout.activity == data.activity,
            )
            .order_by(Workout.deleted_at.is_not(None), Workout.created_at, Workout.id)
            .limit(1)
            .with_for_update()
        )
        return result.scalar_one_or_none()

    def add(self, workout: Workout) -> None:
        """Stage a new workout."""
        self._session.add(workout)

    async def get(self, user_id: uuid.UUID, workout_id: uuid.UUID) -> Workout | None:
        """A workout, only if it belongs to the user and is not deleted, locked for update until
        the transaction ends: concurrent edits, feedback and deletion of one workout run one after
        the other, each on the row as the one before left it (a deleted one is then not found)."""
        result = await self._session.execute(
            select(Workout)
            .where(
                Workout.id == workout_id, Workout.user_id == user_id, Workout.deleted_at.is_(None)
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def mark_deleted(self, workout: Workout, at: datetime) -> None:
        """Hide a workout from lists and the load; the row stays so a re-sync skips it."""
        await self._session.execute(
            update(Workout).where(Workout.id == workout.id).values(deleted_at=at)
        )

    async def between(self, user_id: uuid.UUID, start: date, end: date) -> Sequence[Workout]:
        """Workouts from ``start`` to ``end`` inclusive, newest first."""
        result = await self._session.execute(
            select(Workout)
            .where(
                Workout.user_id == user_id,
                Workout.day >= start,
                Workout.day <= end,
                Workout.deleted_at.is_(None),
            )
            .order_by(Workout.started_at.desc())
        )
        return result.scalars().all()

    async def sources(self, user_id: uuid.UUID) -> list[tuple[WorkoutSource, int, datetime]]:
        """(source, number of workouts, latest start) for each source the user has data from."""
        result = await self._session.execute(
            select(Workout.source, func.count(), func.max(Workout.started_at))
            .where(Workout.user_id == user_id, Workout.deleted_at.is_(None))
            .group_by(Workout.source)
            .order_by(func.max(Workout.started_at).desc())
        )
        return [(source, int(count), last) for source, count, last in result.all()]

    def stream_of(self, user_id: uuid.UUID) -> AsyncIterator[Workout]:
        """Every workout of a user, deleted ones included, oldest first (for the data export)."""
        return stream_rows(
            self._session,
            select(Workout)
            .where(Workout.user_id == user_id)
            .order_by(Workout.started_at, Workout.id),
        )

    async def erase(self, user_id: uuid.UUID) -> None:
        """Delete every workout of a user."""
        await self._session.execute(delete(Workout).where(Workout.user_id == user_id))
