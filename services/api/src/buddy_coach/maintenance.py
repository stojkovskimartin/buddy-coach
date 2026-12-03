"""Nightly clean-up jobs, run on the server by a timer (infra/production).

Run ``python -m buddy_coach.maintenance <command>`` with the API's environment (in production:
``docker compose exec api python -m buddy_coach.maintenance ...``).

- ``purge-photos`` removes meal photos past ``BUDDY_MEAL_PHOTO_RETENTION_DAYS`` for every user.
- ``sweep-photo-folders`` removes photo folders whose account no longer exists (a failed folder
  removal or an upload in flight while the account was deleted).
- ``purge-unverified`` deletes accounts whose e-mail address was not confirmed within 7 days.
- ``purge-attempts`` deletes expired e-mail codes and attempt counts whose window has ended.

Each prints only a count: no ids, no content.
"""

from __future__ import annotations

import argparse
import asyncio
from collections.abc import Awaitable, Callable
from datetime import datetime

from buddy_coach.consent.service import ConsentService
from buddy_coach.core.config import Settings, get_settings
from buddy_coach.core.db import Database
from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.core.events import InProcessEventBus
from buddy_coach.identity.domain import UNVERIFIED_ACCOUNT_TTL
from buddy_coach.identity.service import IdentityService
from buddy_coach.media.service import PhotoService
from buddy_coach.media.storage import LocalPhotoStorage, PhotoStorage
from buddy_coach.profile.service import ProfileService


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


async def _run(command: str, settings: Settings) -> int:
    database = Database(settings.database_url, pool_size=1)
    storage = LocalPhotoStorage(settings.media_dir)
    jobs: dict[str, Callable[[], Awaitable[int]]] = {
        "purge-photos": lambda: purge_meal_photos(settings, database, storage, get_clock()),
        "sweep-photo-folders": lambda: sweep_photo_folders(settings, database, storage),
        "purge-unverified": lambda: purge_unverified_accounts(settings, database, get_clock()),
        "purge-attempts": lambda: purge_attempts(settings, database, get_clock()),
    }
    try:
        return await jobs[command]()
    finally:
        await database.dispose()


def main() -> None:
    """Command line entry point."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "command",
        choices=["purge-photos", "sweep-photo-folders", "purge-unverified", "purge-attempts"],
    )
    args = parser.parse_args()
    count = asyncio.run(_run(args.command, get_settings()))
    print(f"{args.command}: {count} removed")


if __name__ == "__main__":
    main()
