"""Data export and account deletion.

Each module exports and erases its own rows through its service, in the request's session and
without committing; this service owns the transactions. Deletion has two commits: first the
account is blocked and its refresh tokens revoked (so no new request gets in), then connected
accounts are ended at their providers where they offer that (best effort), then every
module's rows are deleted in one transaction, the account last. Photo files go after that commit.
If the second transaction fails, the account is unblocked again so the user can retry.

The JSON and ZIP exports (ADR-0019, ADR-0025) hold about one photo or one batch of rows at a time,
however large the account is, and write nothing decrypted to disk. What cannot grow without end
(the account, the profile, the list of photos, ...) is read before the response starts; the
check-ins, workouts, weights and meals are read through a cursor while they are sent.
"""

from __future__ import annotations

import json
import logging
import uuid
import zipfile
from collections.abc import AsyncIterator, Buffer, Callable, Mapping
from datetime import datetime
from typing import Protocol, TypeVar

from anyio import CancelScope
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.body.schemas import WeightOut
from buddy_coach.checkin.schemas import CheckinRecord
from buddy_coach.coach.domain import Turn
from buddy_coach.coach.schemas import CoachTurnOut
from buddy_coach.consent.schemas import ConsentRecordOut
from buddy_coach.core.jobs import delete_user_jobs
from buddy_coach.identity.schemas import AccountRecord
from buddy_coach.integrations.schemas import ConnectionRecord
from buddy_coach.meals.schemas import MealEntryOut
from buddy_coach.media.schemas import PhotoRecord
from buddy_coach.privacy.schemas import ArchiveData, DataExport, ExportError
from buddy_coach.profile.schemas import ProfileExport
from buddy_coach.recovery.schemas import RecoveryDayOut
from buddy_coach.workouts.schemas import WorkoutRecord

logger = logging.getLogger(__name__)

RecordT = TypeVar("RecordT")
StreamedT = TypeVar("StreamedT", bound=BaseModel, covariant=True)

ARCHIVE_DATA = "data.json"
"""The JSON export inside the ZIP; the images are ``photos/<kind>/<photo_id>.jpg``."""
TEXT_PIECE = 64 * 1024
"""Characters of ``data.json`` collected before they are compressed and sent."""


class Erasable(Protocol):
    """A module that can delete all of a user's rows (joining the caller's transaction)."""

    async def erase_user(self, user_id: uuid.UUID) -> None: ...


class Records(Erasable, Protocol[RecordT]):
    """A module whose export is a list of records."""

    async def export_user(self, user_id: uuid.UUID) -> list[RecordT]: ...


class Stream(Erasable, Protocol[StreamedT]):
    """A module whose records can be too many to hold at once."""

    def export_stream(self, user_id: uuid.UUID) -> AsyncIterator[StreamedT]: ...


class Connections(Records[ConnectionRecord], Protocol):
    """The integrations module: also ends the access at the providers before the erase."""

    async def revoke_user(self, user_id: uuid.UUID) -> None: ...


class Accounts(Erasable, Protocol):
    """What the privacy module needs from the identity module."""

    async def export_user(self, user_id: uuid.UUID) -> AccountRecord: ...

    async def deactivate(
        self, user_id: uuid.UUID, session_id: uuid.UUID | None, password: str
    ) -> None: ...

    async def reactivate(self, user_id: uuid.UUID) -> None: ...


class Profiles(Erasable, Protocol):
    """What the privacy module needs from the profile module."""

    async def export_user(self, user_id: uuid.UUID) -> ProfileExport: ...


class Photos(Records[PhotoRecord], Protocol):
    """What the privacy module needs from the media module."""

    async def delete_user_files(self, user_id: uuid.UUID) -> bool: ...

    async def export_file(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> bytes | None: ...


class PrivacyService:
    """Commits its own transactions."""

    def __init__(
        self,
        session: AsyncSession,
        *,
        accounts: Accounts,
        profiles: Profiles,
        checkins: Stream[CheckinRecord],
        recovery: Records[RecoveryDayOut],
        workouts: Stream[WorkoutRecord],
        weights: Stream[WeightOut],
        meals: Stream[MealEntryOut],
        coach: Records[Turn],
        photos: Photos,
        connections: Connections,
        consents: Records[ConsentRecordOut],
    ) -> None:
        self._session = session
        self._accounts = accounts
        self._profiles = profiles
        self._checkins = checkins
        self._recovery = recovery
        self._workouts = workouts
        self._weights = weights
        self._meals = meals
        self._coach = coach
        self._photos = photos
        self._connections = connections
        self._consents = consents

    async def export_stream(self, user_id: uuid.UUID, now: datetime) -> AsyncIterator[bytes]:
        """Everything stored about the user as UTF-8 JSON, streamed in pieces. Reads the small
        lists and commits before the response starts so pre-stream failures still return an error
        status rather than an aborted 200 stream."""
        data = await self._export_without_streams(user_id, now)
        await self._session.commit()
        return self._json(user_id, data)

    async def _json(self, user_id: uuid.UUID, data: DataExport) -> AsyncIterator[bytes]:
        try:
            async for text in self._document(user_id, data):
                if text:
                    yield text.encode("utf-8")
        except Exception:
            # The 200 is already sent, so the download just stops; this line makes it visible.
            logger.warning("export_json_failed", extra={"user_id": str(user_id)})
            raise

    def _streams(self) -> dict[str, Callable[[uuid.UUID], AsyncIterator[BaseModel]]]:
        """The export's lists that grow with every day of use, by field."""
        return {
            "checkins": self._checkins.export_stream,
            "workouts": self._workouts.export_stream,
            "weights": self._weights.export_stream,
            "meals": self._meals.export_stream,
        }

    async def _export_without_streams(self, user_id: uuid.UUID, now: datetime) -> DataExport:
        profile = await self._profiles.export_user(user_id)
        return DataExport(
            exported_at=now,
            account=await self._accounts.export_user(user_id),
            profile=profile.profile,
            goals=profile.goals,
            checkins=[],
            recovery=await self._recovery.export_user(user_id),
            workouts=[],
            weights=[],
            meals=[],
            coach=[CoachTurnOut.of(t) for t in await self._coach.export_user(user_id)],
            photos=await self._photos.export_user(user_id),
            connections=await self._connections.export_user(user_id),
            consents=await self._consents.export_user(user_id),
        )

    async def archive(self, user_id: uuid.UUID, now: datetime) -> AsyncIterator[bytes]:
        """The export as a ZIP, in pieces: every photo at its original size, decrypted, then
        ``data.json`` (the JSON export and the photos that could not be read). No connection
        sits in a transaction while the photos are sent: the lists that stay small are read
        here, the others at the end."""
        data = await self._export_without_streams(user_id, now)
        await self._session.commit()
        return self._archive(user_id, data)

    async def _archive(self, user_id: uuid.UUID, data: DataExport) -> AsyncIterator[bytes]:
        try:
            async for piece in self._pieces(user_id, data):
                yield piece
        except Exception:
            # The 200 is already sent, so the download just stops; this line makes it visible.
            logger.warning("export_archive_failed", extra={"user_id": str(user_id)})
            raise

    async def _pieces(self, user_id: uuid.UUID, data: DataExport) -> AsyncIterator[bytes]:
        out = _Pieces()
        errors: list[ExportError] = []
        with zipfile.ZipFile(out, "w") as archive:
            for photo in data.photos:
                image = await self._photos.export_file(user_id, photo.id)
                if image is None:
                    errors.append(ExportError(photo_id=photo.id))
                    continue
                # Names from the kind and the photo's UUID only, so no entry points elsewhere.
                name = f"photos/{photo.kind.value}/{photo.id}.jpg"
                archive.writestr(_entry(name, data.exported_at, zipfile.ZIP_STORED), image)
                yield out.take()
            document = ArchiveData(**dict(data), export_errors=errors)
            entry = _entry(ARCHIVE_DATA, data.exported_at, zipfile.ZIP_DEFLATED)
            with archive.open(entry, "w") as file:
                async for text in self._document(user_id, document):
                    file.write(text.encode())
                    if piece := out.take():
                        yield piece
        yield out.take()

    async def _document(self, user_id: uuid.UUID, document: DataExport) -> AsyncIterator[str]:
        """``document`` as JSON in pieces, with the streamed lists read as they are written."""
        streams = self._streams()
        parts: list[str] = []
        size = 0
        async for part in _json_parts(document, streams, user_id):
            parts.append(part)
            size += len(part)
            if size >= TEXT_PIECE:
                yield "".join(parts)
                parts.clear()
                size = 0
        if parts:
            yield "".join(parts)

    async def delete_account(
        self, user_id: uuid.UUID, session_id: uuid.UUID | None, password: str
    ) -> None:
        """Delete the account and all its data. A wrong password changes nothing."""
        await self._accounts.deactivate(user_id, session_id, password)
        await self._session.commit()

        modules: list[Erasable] = [
            self._profiles,
            self._checkins,
            self._recovery,
            self._workouts,
            self._weights,
            self._meals,
            self._coach,
            self._photos,
            self._connections,
            self._consents,
            self._accounts,  # last: the account goes only with everything else
        ]
        try:
            # Best effort and before the erase transaction: no provider call holds it open, and
            # no failure there keeps the account blocked (a cancellation unblocks it below).
            try:
                await self._connections.revoke_user(user_id)
            except Exception as exc:
                logger.warning("integration_revoke_failed", extra={"error": type(exc).__name__})
                await self._session.rollback()
            for module in modules:
                await module.erase_user(user_id)
            # After the connections: nothing can queue a sync for them any more.
            await delete_user_jobs(self._session, user_id)
            await self._session.commit()
        except BaseException:
            # Never leave a blocked account with its data: unblock it so the user can log in again
            # and retry. Refresh tokens stay revoked.
            with CancelScope(shield=True):
                await self._session.rollback()
                await self._accounts.reactivate(user_id)
                await self._session.commit()
            logger.warning("account_deletion_failed", extra={"user_id": str(user_id)})
            raise

        await self._photos.delete_user_files(user_id)
        logger.info("account_deleted", extra={"user_id": str(user_id)})


async def _json_parts(
    document: BaseModel,
    streams: Mapping[str, Callable[[uuid.UUID], AsyncIterator[BaseModel]]],
    user_id: uuid.UUID,
) -> AsyncIterator[str]:
    """The model as JSON, field by field; a field in ``streams`` is a list written record by
    record in place of the model's own value."""
    opening = "{"
    for name, value in document.model_dump(mode="json").items():
        yield f"{opening}{json.dumps(name)}:"
        opening = ","
        if name not in streams:
            yield json.dumps(value, ensure_ascii=False)
            continue
        yield "["
        comma = ""
        async for record in streams[name](user_id):
            yield comma + record.model_dump_json()
            comma = ","
        yield "]"
    yield "}"


def _entry(name: str, at: datetime, compression: int) -> zipfile.ZipInfo:
    """A file in the ZIP, dated at the export, readable by its owner only when unpacked."""
    entry = zipfile.ZipInfo(name, date_time=at.timetuple()[:6])
    entry.compress_type = compression
    entry.external_attr = 0o600 << 16
    return entry


class _Pieces:
    """A write-only file for ``zipfile``: keeps what is written until ``take``. Without ``tell``
    and ``seek`` zipfile streams (sizes in data descriptors after each file)."""

    def __init__(self) -> None:
        self._parts: list[bytes] = []

    def write(self, data: Buffer, /) -> int:
        piece = bytes(data)
        self._parts.append(piece)
        return len(piece)

    def flush(self) -> None:
        pass

    def close(self) -> None:
        pass

    def take(self) -> bytes:
        """Everything written since the last call."""
        piece = b"".join(self._parts)
        self._parts.clear()
        return piece
