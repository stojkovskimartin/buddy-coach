"""Test fixtures.

Unit tests need nothing. Integration tests need ``BUDDY_TEST_DATABASE_URL``; the database is
created if missing, migrated from scratch once per session, and truncated after each test.
"""

from __future__ import annotations

import asyncio
import os
import time
from collections.abc import AsyncIterator
from pathlib import Path

import asyncpg
import httpx
import pytest
from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from sqlalchemy import text
from sqlalchemy.engine import make_url

from buddy_coach.coach.llm import DevLLMProvider, LLMProvider
from buddy_coach.core.db import Database
from buddy_coach.core.mail import CapturingMailer
from buddy_coach.main import create_app
from buddy_coach.models_registry import Base
from tests.support import ApiClient, RecordingEventBus, make_settings

API_ROOT = Path(__file__).resolve().parents[1]


def _alembic_config(url: str) -> Config:
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    return config


async def _ensure_database(url: str) -> None:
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


@pytest.fixture(scope="session")
def database_url() -> str:
    """URL of a freshly migrated test database, or skip if none is configured."""
    url = os.environ.get("BUDDY_TEST_DATABASE_URL")
    if not url:
        pytest.skip("BUDDY_TEST_DATABASE_URL is not set")
    asyncio.run(_ensure_database(url))
    config = _alembic_config(url)
    command.downgrade(config, "base")
    command.upgrade(config, "head")
    return url


@pytest.fixture
def event_bus() -> RecordingEventBus:
    """An event bus that records published events."""
    return RecordingEventBus()


@pytest.fixture
def llm_provider() -> LLMProvider:
    """LLM used by the coach in API tests. Override in a test module to script it."""
    return DevLLMProvider()


@pytest.fixture
def mailer() -> CapturingMailer:
    """Every mail the app sends, kept in memory."""
    return CapturingMailer()


@pytest.fixture
async def clear_of_quarter_hour() -> None:
    """Attempt limits count in fixed windows that end every 15 minutes (``identity.limits``). A
    test that starts just before such an end would see its count begin again: wait for the next."""
    left = 900 - time.time() % 900
    if left < 10:
        await asyncio.sleep(left)


@pytest.fixture
async def app(
    clear_of_quarter_hour: None,
    database_url: str,
    event_bus: RecordingEventBus,
    llm_provider: LLMProvider,
    mailer: CapturingMailer,
) -> AsyncIterator[FastAPI]:
    """App wired to the test database; all tables are emptied afterwards."""
    database = Database(database_url, use_null_pool=True)
    application = create_app(
        make_settings(database_url=database_url),
        database=database,
        event_bus=event_bus,
        llm_provider=llm_provider,
        mailer=mailer,
    )
    yield application
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    async with database.engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} CASCADE"))
    await database.dispose()


@pytest.fixture
async def client(app: FastAPI, mailer: CapturingMailer) -> AsyncIterator[httpx.AsyncClient]:
    """HTTP client talking to the app in-process; it carries the app's mailer for the helpers
    that read codes (``tests.support.last_code``)."""
    transport = httpx.ASGITransport(app=app)
    async with ApiClient(mailer, transport=transport, base_url="http://test") as http:
        yield http
