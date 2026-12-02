"""Give the end-to-end tests an empty, migrated database (run with `uv run --project`).

Creates the database named in BUDDY_DATABASE_URL if it is missing, drops and recreates its
``public`` schema, and migrates it to the newest version, so every run starts from the same
state. Only names like ``buddy_e2e`` are accepted, so a developer's own data is never wiped.
"""

import asyncio
import os
import re
import sys
from pathlib import Path

import asyncpg
from alembic import command
from alembic.config import Config
from sqlalchemy.engine import make_url

API_ROOT = Path(__file__).resolve().parents[3] / "services" / "api"
NAME = re.compile(r"^[a-z0-9_]*_e2e(_[a-z0-9]+)?$")


async def connect(url: str, database: str) -> asyncpg.Connection:
    parsed = make_url(url)
    return await asyncpg.connect(
        user=parsed.username,
        password=parsed.password,
        host=parsed.host,
        port=parsed.port or 5432,
        database=database,
    )


async def empty_database(url: str, name: str) -> None:
    admin = await connect(url, "postgres")
    try:
        exists = await admin.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", name)
        if not exists:
            await admin.execute(f'CREATE DATABASE "{name}"')  # name checked against NAME
    finally:
        await admin.close()
    db = await connect(url, name)
    try:
        await db.execute("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;")
    finally:
        await db.close()


def main() -> None:
    url = os.environ["BUDDY_DATABASE_URL"]
    name = make_url(url).database or ""
    if not NAME.fullmatch(name):
        sys.exit(
            f"The end-to-end database is wiped on every run; its name must match {NAME.pattern}."
        )
    asyncio.run(empty_database(url, name))
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    command.upgrade(config, "head")


if __name__ == "__main__":
    main()
