"""Photo use cases. Files are written before the record is committed and removed after it is
deleted, so a record never points at a missing file."""

from __future__ import annotations

import logging
import uuid
from collections.abc import Sequence
from datetime import UTC, date, timedelta
from typing import Protocol

from anyio import CancelScope, CapacityLimiter, to_thread
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.core.clock import local_date
from buddy_coach.core.deps import Clock
from buddy_coach.core.errors import ConflictError, NotFoundError, PhotoUnreadableError
from buddy_coach.media.domain import (
    PhotoKind,
    check_quota,
    process_photo,
    shrink_for_model,
    validate_range,
)
from buddy_coach.media.models import Photo
from buddy_coach.media.repository import PhotoRepository
from buddy_coach.media.schemas import PhotoRecord
from buddy_coach.media.storage import PhotoStorage, Size

logger = logging.getLogger(__name__)

PROCESSING = CapacityLimiter(2)
"""Decoding a large photo takes a few hundred MB for a moment; at most two at a time."""


def _photo_id(user_id: uuid.UUID, client_id: uuid.UUID) -> uuid.UUID:
    """Deterministic per-user photo id derived from the client's upload id (ADR-0028)."""
    return uuid.uuid5(user_id, str(client_id))


class TimezoneLookup(Protocol):
    """What the media module needs from the profile module."""

    async def timezone_for(self, user_id: uuid.UUID) -> str | None: ...


class PhotoService:
    """Commits its own transactions."""

    def __init__(
        self,
        session: AsyncSession,
        storage: PhotoStorage,
        profiles: TimezoneLookup,
        now: Clock,
        meal_retention_days: int,
    ) -> None:
        self._session = session
        self._repo = PhotoRepository(session)
        self._storage = storage
        self._profiles = profiles
        self._now = now
        self._meal_retention = timedelta(days=meal_retention_days)

    async def find(self, user_id: uuid.UUID, client_id: uuid.UUID, kind: PhotoKind) -> Photo | None:
        """The photo stored earlier under this client id, if any; 409 if of another kind."""
        stored = await self._repo.get(user_id, _photo_id(user_id, client_id))
        if stored is not None and stored.kind is not kind:
            raise ConflictError("This photo id was already used for another kind of photo.")
        return stored

    async def upload(
        self,
        user_id: uuid.UUID,
        kind: PhotoKind,
        data: bytes,
        *,
        client_id: uuid.UUID | None = None,
    ) -> Photo:
        """Shrink and store a photo. A new avatar replaces the old one; meal photos older than
        the retention period are removed on the way. When ``client_id`` is given, the photo's id
        is derived from it and the user's id so a retried upload returns the existing photo
        (ADR-0028). The lookup, quota check, file write and DB commit run under a per-user lock
        so concurrent uploads cannot exceed the quota or clobber/delete a committed photo file."""
        processed = await to_thread.run_sync(process_photo, data, limiter=PROCESSING)
        today = await self.today(user_id)
        photo_id = _photo_id(user_id, client_id) if client_id is not None else uuid.uuid4()
        photo = Photo(
            id=photo_id,
            user_id=user_id,
            kind=kind,
            day=today,
            width=processed.width,
            height=processed.height,
        )
        await self._repo.lock_user(user_id)
        if client_id is not None:
            existing = await self.find(user_id, client_id, kind)
            if existing is not None:
                return existing
        await self._check_quota(user_id, kind, today)
        replaced = list(await self._repo.expired_meals(user_id, today - self._meal_retention))
        if kind is PhotoKind.AVATAR:
            replaced += await self._repo.of_kind(user_id, PhotoKind.AVATAR)
        try:
            await self._storage.put(user_id, photo.id, processed.full, processed.thumb)
            await self._repo.remove(replaced)
            self._repo.add(photo)
            await self._session.commit()
        except BaseException:
            with CancelScope(shield=True):  # clean up even when the request was cancelled
                await self._storage.delete(user_id, photo.id)
            raise
        await self._delete_files(user_id, replaced)
        return photo

    async def check_quota(self, user_id: uuid.UUID, kind: PhotoKind) -> None:
        """429 ``photo_quota_exceeded`` when the user has the day's limit of this kind (their
        local day) or the most photos an account keeps (meal photos past the retention period
        not counted). Checked before an upload is read, and again by ``upload`` under a lock."""
        await self._check_quota(user_id, kind, await self.today(user_id))

    async def _check_quota(self, user_id: uuid.UUID, kind: PhotoKind, today: date) -> None:
        check_quota(
            kind,
            of_kind_today=await self._repo.count_of_kind(user_id, kind, today),
            total=await self._repo.count_kept(user_id, meals_since=today - self._meal_retention),
        )

    async def purge_expired_meals(self) -> int:
        """Remove every user's meal photos past the retention period (the nightly job); returns
        how many were removed. Each user's "today" follows their time zone, as on upload."""
        # No time zone is more than a day ahead of UTC, so this finds every candidate.
        latest_today = self._now().astimezone(UTC).date() + timedelta(days=1)
        removed = 0
        for user_id in await self._repo.owners_of_meals_before(latest_today - self._meal_retention):
            today = await self.today(user_id)
            expired = await self._repo.expired_meals(user_id, today - self._meal_retention)
            await self._repo.remove(expired)
            await self._session.commit()
            await self._delete_files(user_id, expired)
            removed += len(expired)
        return removed

    async def owners_of_files(self) -> list[uuid.UUID]:
        """Ids of every user with a photo folder (for the sweep of folders without an account)."""
        return await self._storage.owners()

    async def history(
        self, user_id: uuid.UUID, kind: PhotoKind | None, start: date, end: date
    ) -> Sequence[Photo]:
        """Photos in a date range, newest first."""
        validate_range(start, end)
        return await self._repo.between(user_id, kind, start, end)

    async def avatar(self, user_id: uuid.UUID) -> Sequence[Photo]:
        """The current profile picture (none or one)."""
        return await self._repo.of_kind(user_id, PhotoKind.AVATAR)

    async def image(self, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> bytes:
        """The JPEG of one of the user's photos."""
        photo = await self._get(user_id, photo_id)
        return await self._storage.get(user_id, photo.id, size)

    async def meal_image(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> bytes:
        """One of the user's meal photos for food recognition: at most 768 px, re-encoded as a
        JPEG without metadata. Another user's photo, or a progress or profile photo, is not
        found (404)."""
        photo = await self._get(user_id, photo_id)
        if photo.kind is not PhotoKind.MEAL:
            raise NotFoundError("Photo not found.")
        data = await self._storage.get(user_id, photo.id, "full")
        return await to_thread.run_sync(shrink_for_model, data, limiter=PROCESSING)

    async def delete(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> None:
        """Remove a photo and its files."""
        photo = await self._get(user_id, photo_id)
        await self._repo.remove([photo])
        await self._session.commit()
        await self._delete_files(user_id, [photo])

    async def today(self, user_id: uuid.UUID) -> date:
        """Today in the athlete's time zone."""
        return local_date(self._now(), await self._profiles.timezone_for(user_id))

    async def export_user(self, user_id: uuid.UUID) -> list[PhotoRecord]:
        """Every photo record of the user, for the data export."""
        return [PhotoRecord.model_validate(row) for row in await self._repo.all_of(user_id)]

    async def export_file(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> bytes | None:
        """The original-size JPEG of one of the user's photos for the data export, decrypted; None
        if its file is missing, unreadable or does not decrypt (logged with the ids only). Reads
        the storage only, not the database, so it works after the request's session is closed."""
        try:
            return await self._storage.get(user_id, photo_id, "full")
        except (NotFoundError, PhotoUnreadableError, OSError):
            logger.warning(
                "photo_not_exported", extra={"user_id": str(user_id), "photo_id": str(photo_id)}
            )
            return None

    async def erase_user(self, user_id: uuid.UUID) -> None:
        """Delete every photo record of the user. Joins the caller's transaction (no commit)."""
        await self._repo.erase(user_id)

    async def delete_user_files(self, user_id: uuid.UUID) -> bool:
        """Remove all of the user's photo files, after ``erase_user`` was committed. False if the
        folder could not be removed (logged; the nightly sweep tries again)."""
        try:
            await self._storage.delete_user(user_id)
        except OSError:
            # The records are gone; left-over files are only disk space. Id only, no content.
            logger.warning("photo_dir_not_deleted", extra={"user_id": str(user_id)})
            return False
        return True

    async def _get(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> Photo:
        photo = await self._repo.get(user_id, photo_id)
        if photo is None:
            raise NotFoundError("Photo not found.")
        return photo

    async def _delete_files(self, user_id: uuid.UUID, photos: Sequence[Photo]) -> None:
        for photo in photos:
            try:
                await self._storage.delete(user_id, photo.id)
            except OSError:
                # The record is gone; a left-over file is only disk space. Ids only, no content.
                logger.warning("photo_file_not_deleted", extra={"photo_id": str(photo.id)})
