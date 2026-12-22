"""Maintenance jobs, run on the server by a timer or by deploy.sh (infra/production).

Run ``python -m buddy_coach.maintenance <command>`` with the API's environment (in production:
``docker compose exec api python -m buddy_coach.maintenance ...``).

- ``purge-photos`` removes meal photos past ``BUDDY_MEAL_PHOTO_RETENTION_DAYS`` for every user
  (nightly).
- ``purge-coach`` removes messages to the coach and their answers past
  ``BUDDY_COACH_RETENTION_DAYS`` for every user (nightly).
- ``sweep-photo-folders`` removes photo folders whose account no longer exists (a failed folder
  removal or an upload in flight while the account was deleted) (nightly).
- ``sweep-orphans`` deletes rows of every table with a ``user_id`` column whose account no longer
  exists (a request in flight while the account was deleted wrote after the erase) (nightly).
- ``purge-unverified`` deletes accounts whose e-mail address was not confirmed within 7 days
  (nightly).
- ``purge-attempts`` deletes expired e-mail codes and attempt counts whose window has ended
  (nightly).
- ``encrypt-photos`` encrypts photo files stored before encryption at rest (ADR-0013); run by
  every deploy, safe to repeat.

They print only counts: no ids, no content.
"""

from __future__ import annotations

import argparse
import asyncio
import uuid
from collections import Counter
from collections.abc import Awaitable, Callable
from datetime import datetime
from functools import partial

from sqlalchemy import Table, delete, exists, select, tuple_

from buddy_coach.coach.service import ConversationService
from buddy_coach.consent.service import ConsentService
from buddy_coach.core.config import Settings, get_settings
from buddy_coach.core.db import Database
from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.core.events import InProcessEventBus
from buddy_coach.identity.domain import UNVERIFIED_ACCOUNT_TTL
from buddy_coach.identity.service import IdentityService
from buddy_coach.media.repository import PhotoRepository
from buddy_coach.media.service import PhotoService
from buddy_coach.media.storage import EncryptedPhotoStorage, LocalPhotoStorage, PhotoStorage
from buddy_coach.models_registry import Base
from buddy_coach.profile.service import ProfileService

COMMANDS = (
    "purge-photos",
    "purge-coach",
    "sweep-photo-folders",
    "sweep-orphans",
    "purge-unverified",
    "purge-attempts",
    "encrypt-photos",
)


async def purge_meal_photos(
    settings: Settings, database: Database, storage: PhotoStorage, now: Clock
) -> int:
    """Remove every user's meal photos past the retention period; returns how many."""
    async with database.session_factory() as session:
        service = PhotoService(
            session,
            storage,
            ProfileService(session, InProcessEventBus()),
            now=now,
            meal_retention_days=settings.meal_photo_retention_days,
        )
        return await service.purge_expired_meals()


async def purge_coach_messages(settings: Settings, database: Database, now: Clock) -> int:
    """Remove every user's exchanges with the coach past the retention period; returns how many."""
    async with database.session_factory() as session:
        return await ConversationService(session, settings, now=now).purge_expired()


async def sweep_photo_folders(settings: Settings, database: Database, storage: PhotoStorage) -> int:
    """Remove photo folders of accounts that no longer exist; returns how many were removed."""
    async with database.session_factory() as session:
        events = InProcessEventBus()
        photos = PhotoService(
            session,
            storage,
            ProfileService(session, events),
            now=get_clock(),
            meal_retention_days=settings.meal_photo_retention_days,
        )
        owners = await photos.owners_of_files()
        accounts = await IdentityService(session, settings, events).existing_user_ids(owners)
        removed = 0
        for owner in owners:
            if owner not in accounts and await photos.delete_user_files(owner):
                removed += 1
        return removed


ACCOUNTS = "identity_users"
SWEEP_BATCH = 1000


def user_tables() -> list[Table]:
    """Every table with a ``user_id`` column, read from the models (so a new table is covered
    without changes here), children before parents. A ``user_id`` column must always hold the
    account's UUID (``identity_users.id``): the sweep deletes rows whose value names no account."""
    return [t for t in reversed(Base.metadata.sorted_tables) if "user_id" in t.c]


async def sweep_orphans(database: Database, batch: int = SWEEP_BATCH) -> Counter[str]:
    """Delete rows whose account no longer exists, ``batch`` rows per transaction; returns the
    count per table (only tables with deletions). A blocked account (deletion in progress)
    still exists, so its rows are left to the deletion. Safe to repeat.

    The one job that reads every module's tables directly: like Alembic it works on the schema,
    not on a module's data, and it only deletes rows that no module can reach any more.
    """
    accounts = Base.metadata.tables[ACCOUNTS]
    counts: Counter[str] = Counter()
    for table in user_tables():
        key = tuple_(*table.primary_key.columns)
        orphans = (
            select(*table.primary_key.columns)
            .where(~exists().where(accounts.c.id == table.c.user_id))
            .limit(batch)
        )
        while True:
            async with database.session_factory() as session:
                result = await session.execute(delete(table).where(key.in_(orphans)))
                await session.commit()
            deleted = int(result.rowcount)  # type: ignore[attr-defined]
            counts[table.name] += deleted
            if deleted < batch:
                break
    return +counts


async def purge_unverified_accounts(settings: Settings, database: Database, now: Clock) -> int:
    """Delete accounts that never confirmed their address within 7 days; returns how many.

    Such an account never got a token (login, verification and reset are the only ways in, and
    each needs the address confirmed), so it holds nothing but its sign-up consent and its
    codes: those go with it, one account per transaction.
    """
    cutoff: datetime = now() - UNVERIFIED_ACCOUNT_TTL
    removed = 0
    async with database.session_factory() as session:
        accounts = IdentityService(session, settings, InProcessEventBus())
        consents = ConsentService(session, now=now)
        for user_id in await accounts.unverified_before(cutoff):
            # Deleted only if still unverified (it may have been confirmed since the list was read).
            if await accounts.delete_if_unverified(user_id):
                await consents.erase_user(user_id)
                removed += 1
            await session.commit()
    return removed


async def purge_attempts(settings: Settings, database: Database, now: Clock) -> int:
    """Delete expired e-mail codes and ended attempt windows; returns how many rows."""
    async with database.session_factory() as session:
        accounts = IdentityService(session, settings, InProcessEventBus())
        return await accounts.purge_expired_records(now())


async def encrypt_photos(
    settings: Settings, database: Database, storage: EncryptedPhotoStorage
) -> Counter[str]:
    """Encrypt every plain photo file whose photo record exists; files without a record are left
    alone (the purge and the sweep remove them). Returns counts per outcome: ``encrypted``,
    ``already`` (encrypted before), ``skipped`` (no record, or deleted meanwhile) and
    ``unreadable`` (neither format; left as it is)."""
    counts: Counter[str] = Counter()

    async def has_record(user_id: uuid.UUID, photo_id: uuid.UUID) -> bool:
        # A fresh session per check, so a photo deleted a moment ago is seen as gone.
        async with database.session_factory() as session:
            return await PhotoRepository(session).get(user_id, photo_id) is not None

    for user_id in await storage.owners():
        for photo_id, size in await storage.files_of(user_id):
            if not await has_record(user_id, photo_id):
                counts["skipped"] += 1
                continue
            outcome = await storage.encrypt_in_place(
                user_id, photo_id, size, partial(has_record, user_id, photo_id)
            )
            counts["skipped" if outcome == "gone" else outcome] += 1
    return counts


async def _run(command: str, settings: Settings) -> str:
    database = Database(settings.database_url, pool_size=1)
    storage = EncryptedPhotoStorage(
        LocalPhotoStorage(settings.media_dir),
        settings.media_key_bytes(),
        read_plaintext=settings.media_read_plaintext,
    )

    async def purge() -> str:
        return f"{await purge_meal_photos(settings, database, storage, get_clock())} removed"

    async def coach() -> str:
        return f"{await purge_coach_messages(settings, database, get_clock())} removed"

    async def sweep() -> str:
        return f"{await sweep_photo_folders(settings, database, storage)} removed"

    async def orphans() -> str:
        counts = await sweep_orphans(database)
        per_table = ", ".join(f"{name} {n}" for name, n in sorted(counts.items()))
        return f"{counts.total()} removed" + (f" ({per_table})" if per_table else "")

    async def unverified() -> str:
        return f"{await purge_unverified_accounts(settings, database, get_clock())} removed"

    async def attempts() -> str:
        return f"{await purge_attempts(settings, database, get_clock())} removed"

    async def encrypt() -> str:
        counts = await encrypt_photos(settings, database, storage)
        return ", ".join(
            f"{counts[outcome]} {outcome}"
            for outcome in ("encrypted", "already", "skipped", "unreadable")
        )

    jobs: dict[str, Callable[[], Awaitable[str]]] = {
        "purge-photos": purge,
        "purge-coach": coach,
        "sweep-photo-folders": sweep,
        "sweep-orphans": orphans,
        "purge-unverified": unverified,
        "purge-attempts": attempts,
        "encrypt-photos": encrypt,
    }
    try:
        return await jobs[command]()
    finally:
        await database.dispose()


def main() -> None:
    """Command line entry point."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=COMMANDS)
    args = parser.parse_args()
    report = asyncio.run(_run(args.command, get_settings()))
    print(f"{args.command}: {report}")


if __name__ == "__main__":
    main()
