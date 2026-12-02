"""Give the end-to-end tests an empty, migrated database (run from services/api with uv).

Creates the database named in BUDDY_DATABASE_URL if it is missing, then migrates it down to
nothing and up to the newest version, so every run starts from the same state. Refuses any
database whose name does not contain "e2e", so a developer's own data is never wiped.
"""

import asyncio
import os
import sys

import asyncpg
from alembic import command
from alembic.config import Config
from sqlalchemy.engine import make_url


async def ensure_database(url: str) -> None:
    parsed = make_url(url)
    admin = await asyncpg.connect(
        user=parsed.username,
        password=parsed.password,
        host=parsed.host,
        port=parsed.port or 5432,
        database="postgres",
    )
    try:
        exists = await admin.fetchval(
            "SELECT 1 FROM pg_database WHERE datname = $1", parsed.database
        )
        if not exists:
            await admin.execute(f'CREATE DATABASE "{parsed.database}"')
    finally:
        await admin.close()


def main() -> None:
    url = os.environ["BUDDY_DATABASE_URL"]
    if "e2e" not in (make_url(url).database or ""):
        sys.exit("The end-to-end database name must contain 'e2e'; it is wiped on every run.")
    asyncio.run(ensure_database(url))
    config = Config("alembic.ini")
    config.set_main_option("sqlalchemy.url", url)
    command.downgrade(config, "base")
    command.upgrade(config, "head")


if __name__ == "__main__":
    main()
