"""Maintenance jobs, run on the server by a timer or by deploy.sh (infra/production).

Run ``python -m buddy_coach.maintenance <command>`` with the API's environment (in production:
``docker compose exec api python -m buddy_coach.maintenance ...``).

- ``purge-photos`` removes meal photos past ``BUDDY_MEAL_PHOTO_RETENTION_DAYS`` for every user
  (nightly).
- ``purge-coach`` removes messages to the coach and their answers past
  ``BUDDY_COACH_RETENTION_DAYS`` for every user (nightly).
- ``purge-recovery`` removes sleep and recovery values of devices older than 30 days for every
  user; saved check-ins stay (nightly).
- ``sweep-photo-folders`` removes photo folders whose account no longer exists (a failed folder
  removal or an upload in flight while the account was deleted) (nightly).
- ``sweep-orphans`` deletes rows of every table with a ``user_id`` column whose account no longer
  exists (a request in flight while the account was deleted wrote after the erase) (nightly).
- ``purge-unverified`` deletes accounts whose e-mail address was not confirmed within 7 days
  (nightly).
- ``purge-attempts`` deletes expired e-mail codes, second-factor challenges and login sessions
  (refresh tokens) and attempt counts whose window has ended (nightly).
- ``purge-jobs`` deletes background jobs that were done or failed more than 14 days ago (nightly).
- ``sync-accounts`` syncs the connected accounts that are due (``BUDDY_AUTO_SYNC_HOURS``,
  ``BUDDY_AUTO_SYNC_PROVIDERS``, ADR-0029) (hourly, by its own timer); does nothing while another
  run is at work; exits with 1 when an account failed for a reason on our side.
- ``encrypt-photos`` brings every photo file to the current media key: encrypts files stored
  before encryption at rest (ADR-0013) and re-encrypts those of the previous key;
  run by every deploy, safe to repeat; exits with 1 when a file opens with no configured key.
- ``rotate-media-key`` does the same, re-seals the authenticator secrets and the
  conversations with the coach too, and says whether anything still needs the previous key
  (ADR-0020). Safe to repeat; exits with 1 when something opens with no configured key.
- ``drop-old-recovery-codes`` deletes the recovery codes made with the previous media key, to
  finish a rotation without waiting for their owners (docs/hosting.md). Skips accounts whose
  authenticator secret is not under the current key yet, and exits with 1 then.

They print only counts, no content; a photo file that does not open is logged to stderr with its
user and photo ids.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
import uuid
from collections import Counter
from collections.abc import Awaitable, Callable
from datetime import datetime
from functools import partial

import httpx
from sqlalchemy import Table, delete, exists, select, tuple_

from buddy_coach.coach.service import ConversationService
from buddy_coach.consent.service import ConsentService
from buddy_coach.core.config import Settings, get_settings
from buddy_coach.core.db import Database
from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.core.events import InProcessEventBus
from buddy_coach.core.jobs import FINISHED_RETENTION, purge_finished
from buddy_coach.core.logging import configure_logging
from buddy_coach.core.security import media_keyring
from buddy_coach.identity.domain import UNVERIFIED_ACCOUNT_TTL
from buddy_coach.identity.service import IdentityService
from buddy_coach.integrations.auto_sync import INTERNAL_ERROR, sync_due_accounts
from buddy_coach.integrations.deps import build_provider_clients
from buddy_coach.integrations.service import purge_expired_states
from buddy_coach.media.repository import PhotoRepository
from buddy_coach.media.service import PhotoService
from buddy_coach.media.storage import EncryptedPhotoStorage, LocalPhotoStorage, PhotoStorage
from buddy_coach.models_registry import Base
from buddy_coach.profile.service import ProfileService
from buddy_coach.recovery.service import RecoveryService

logger = logging.getLogger(__name__)

COMMANDS = (
    "purge-photos",
    "purge-coach",
    "purge-recovery",
    "sweep-photo-folders",
    "sweep-orphans",
    "purge-unverified",
    "purge-attempts",
    "purge-jobs",
    "sync-accounts",
    "encrypt-photos",
    "rotate-media-key",
    "drop-old-recovery-codes",
)

PROVIDER_TIMEOUT = httpx.Timeout(10.0, connect=5.0)
PHOTO_OUTCOMES = ("encrypted", "reencrypted", "already", "skipped", "unreadable")
KEY_PROBLEM = (
    "PROBLEM: some of these open with no configured key. If a media key or its id was removed or "
    'changed, put it back, and remove no key (docs/hosting.md, "Changing the media key", step 4).'
)
ID_PROBLEM = (
    "PROBLEM: authenticator secrets or conversations with the coach open with the current key but "
    "name another id. Put the right BUDDY_MEDIA_KEY_ID back; they were left as they are "
    '(docs/hosting.md, "Changing the media key", step 4).'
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


async def purge_recovery_days(database: Database, now: Clock) -> int:
    """Remove every user's device sleep and recovery values past 30 days; returns how many."""
    async with database.session_factory() as session:
        profiles = ProfileService(session, InProcessEventBus())
        return await RecoveryService(session, profiles, now=now).purge_expired()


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
    """Delete expired codes, challenges, unconfirmed authenticator enrolments and addresses,
    changes of address past their undo window, login sessions, pending OAuth states and ended
    attempt windows; returns how many rows."""
    at = now()
    async with database.session_factory() as session:
        accounts = IdentityService(session, settings, InProcessEventBus())
        return await accounts.purge_expired_records(at) + await purge_expired_states(session, at)


async def purge_jobs(database: Database, now: Clock) -> int:
    """Delete finished (done/failed) background jobs older than ``FINISHED_RETENTION``."""
    async with database.session_factory() as session:
        return await purge_finished(session, now() - FINISHED_RETENTION)


async def encrypt_photos(
    settings: Settings, database: Database, storage: EncryptedPhotoStorage
) -> Counter[str]:
    """Bring every photo file whose photo record exists to the current media key; files without a
    record are left alone (the purge and the sweep remove them). Returns counts per outcome:
    ``encrypted`` (was plain), ``reencrypted`` (was under the previous key), ``already``,
    ``skipped`` (no record, or deleted meanwhile) and ``unreadable`` (not a photo file, or it
    opens with no configured key; left as it is)."""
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
            if outcome == "unreadable":
                logger.error(
                    "photo_unreadable",
                    extra={"user_id": str(user_id), "photo_id": str(photo_id), "size": size},
                )
    return counts


async def sync_accounts(settings: Settings, database: Database, now: Clock) -> tuple[str, bool]:
    """Sync the connected accounts that are due; the report holds only counts and, for an
    error on our side, its type. False when an
    account failed for a reason on our side."""
    if not settings.auto_sync_hours:
        return "turned off (BUDDY_AUTO_SYNC_HOURS=0)", True
    async with httpx.AsyncClient(timeout=PROVIDER_TIMEOUT) as http:
        clients = build_provider_clients(settings, http, now)
        counts = await sync_due_accounts(settings, database, clients, now)
    if counts is None:
        return "another run is still at work", True
    report = ", ".join(f"{n} {name}" for name, n in sorted(counts.items())) or "no accounts"
    return report, not any(name.startswith(INTERNAL_ERROR) for name in counts)


def _per_outcome(counts: Counter[str], outcomes: tuple[str, ...]) -> str:
    return ", ".join(f"{counts[outcome]} {outcome}" for outcome in outcomes)


async def rotate_media_key(
    settings: Settings, database: Database, storage: EncryptedPhotoStorage
) -> tuple[str, bool]:
    """Bring photo files, authenticator secrets and conversations with the coach to the current
    media key; recovery codes are HMACs and stay under the key they were made with. Returns the
    report, whose last line says whether the previous key is still needed, and False
    when something opens with no configured key (a key removed too early, or a damaged photo) or
    the current id is wrong."""
    photos = await encrypt_photos(settings, database, storage)
    async with database.session_factory() as session:
        accounts = IdentityService(session, settings, InProcessEventBus())
        secrets = await accounts.reseal_totp_secrets()
        codes = await accounts.recovery_code_accounts()
        turns = await ConversationService(session, settings, now=get_clock()).reseal()
    current, previous = settings.media_key_id, settings.media_key_previous_id
    under_previous = codes.get(previous, 0) if previous is not None else 0
    keyless = sum(n for key_id, n in codes.items() if key_id not in {current, previous})
    lines = [
        f"photo files: {_per_outcome(photos, PHOTO_OUTCOMES)}",
        "authenticator secrets: "
        + _per_outcome(secrets, ("resealed", "already", "unreadable"))
        + f", {secrets['wrong_id']} wrong id",
        "exchanges with the coach: "
        + _per_outcome(turns, ("resealed", "already", "unreadable"))
        + f", {turns['wrong_id']} wrong id",
        f"accounts with recovery codes: {codes.get(current, 0)} current key, "
        f"{under_previous} previous key, {keyless} missing key",
    ]
    unexplained = secrets["unreadable"] or turns["unreadable"] or keyless
    wrong_id = secrets["wrong_id"] or turns["wrong_id"]
    if photos["unreadable"] or unexplained:
        lines.append(KEY_PROBLEM)
    if wrong_id:
        lines.append(ID_PROBLEM)
    if under_previous:
        lines.append(
            f"The previous key is STILL NEEDED: recovery codes of {under_previous} account(s). "
            "Keep BUDDY_MEDIA_KEY_PREVIOUS."
        )
    elif unexplained or wrong_id:
        lines.append("Remove no key until this is solved.")
    elif photos["unreadable"]:
        lines.append(
            "Apart from the unreadable photo files, nothing needs a previous key. They "
            "may need a key that is not configured: remove no key until every key ever used has "
            "been tried and they are confirmed damaged (step 4)."
        )
    elif previous is None:
        lines.append("Everything is under the current key; no previous key is configured.")
    else:
        lines.append(
            "Nothing needs the previous key any more: remove BUDDY_MEDIA_KEY_PREVIOUS and "
            "BUDDY_MEDIA_KEY_PREVIOUS_ID."
        )
    ok = not (photos["unreadable"] or unexplained or wrong_id)
    return "\n  ".join(lines), ok


async def _run(command: str, settings: Settings) -> tuple[str, bool]:
    """The command's report and whether it succeeded."""
    database = Database(settings.database_url, pool_size=1)
    storage = EncryptedPhotoStorage(
        LocalPhotoStorage(settings.media_dir),
        media_keyring(settings),
        read_plaintext=settings.media_read_plaintext,
    )

    async def purge() -> str:
        return f"{await purge_meal_photos(settings, database, storage, get_clock())} removed"

    async def coach() -> str:
        return f"{await purge_coach_messages(settings, database, get_clock())} removed"

    async def recovery() -> str:
        return f"{await purge_recovery_days(database, get_clock())} removed"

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

    async def jobs_purge() -> str:
        return f"{await purge_jobs(database, get_clock())} removed"

    async def encrypt() -> tuple[str, bool]:
        counts = await encrypt_photos(settings, database, storage)
        report = _per_outcome(counts, PHOTO_OUTCOMES)
        if counts["unreadable"]:
            running = "If this ran in a deploy: the new version is already running."
            return f"{report}\n  {KEY_PROBLEM}\n  {running}", False
        return report, True

    async def drop_codes() -> tuple[str, bool]:
        async with database.session_factory() as session:
            accounts = IdentityService(session, settings, InProcessEventBus())
            removed, skipped = await accounts.drop_old_recovery_codes()
        report = f"{removed} removed, {skipped} account(s) skipped"
        if skipped:
            report += (
                "\n  PROBLEM: nothing was deleted for the skipped accounts. Run rotate-media-key "
                "with the previous key configured, then this again."
            )
        return report, not skipped

    jobs: dict[str, Callable[[], Awaitable[str]]] = {
        "purge-photos": purge,
        "purge-coach": coach,
        "purge-recovery": recovery,
        "sweep-photo-folders": sweep,
        "sweep-orphans": orphans,
        "purge-unverified": unverified,
        "purge-attempts": attempts,
        "purge-jobs": jobs_purge,
    }
    checked_jobs: dict[str, Callable[[], Awaitable[tuple[str, bool]]]] = {
        "encrypt-photos": encrypt,
        "sync-accounts": partial(sync_accounts, settings, database, get_clock()),
        "rotate-media-key": partial(rotate_media_key, settings, database, storage),
        "drop-old-recovery-codes": drop_codes,
    }
    try:
        if command in checked_jobs:
            return await checked_jobs[command]()
        return await jobs[command](), True
    finally:
        await database.dispose()


def main() -> None:
    """Command line entry point."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=COMMANDS)
    args = parser.parse_args()
    configure_logging("WARNING", sys.stderr)  # stdout is the report
    report, ok = asyncio.run(_run(args.command, get_settings()))
    print(f"{args.command}: {report}")
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
