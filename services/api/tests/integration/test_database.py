"""The migrations and the ORM models must describe the same schema."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import httpx
import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import create_async_engine

from buddy_coach.models_registry import Base
from tests.conftest import _alembic_config

pytestmark = pytest.mark.integration


async def test_migrations_match_models(database_url: str) -> None:
    engine = create_async_engine(database_url)

    def _diff(connection: Connection) -> list[object]:
        context = MigrationContext.configure(connection, opts={"compare_type": True})
        return list(compare_metadata(context, Base.metadata))

    async with engine.connect() as conn:
        diff = await conn.run_sync(_diff)
    await engine.dispose()
    assert diff == []


async def test_readiness_reports_database_up(client: httpx.AsyncClient) -> None:
    response = await client.get("/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "up"}


def test_existing_login_sessions_get_one_id_and_survive_the_migration(database_url: str) -> None:
    """Migration 0027 on a database with rows, up, down and up again: every token rotated from
    one login shares a session, other logins have their own, and no token is changed or lost."""
    config = _alembic_config(database_url)
    user, root, middle, last, sibling, cut_off, other = (uuid.uuid4() for _ in range(7))

    async def run(statement: str, *rows: dict[str, Any]) -> list[Any]:
        engine = create_async_engine(database_url)
        async with engine.begin() as conn:
            result = await conn.execute(text(statement), list(rows) or None)
            found = list(result) if result.returns_rows else []
        await engine.dispose()
        return found

    command.downgrade(config, "0026")
    try:
        asyncio.run(
            run(
                "INSERT INTO identity_users (id, email, password_hash, is_active) "
                "VALUES (:id, 'rows@example.com', 'x', true)",
                {"id": user},
            )
        )
        tokens = [
            {"id": id_, "user": user, "parent": parent, "jti": id_.hex, "reason": reason}
            for id_, parent, reason in [
                (root, None, "rotated"),
                (middle, root, "rotated"),
                (last, middle, None),
                (sibling, middle, None),
                (cut_off, None, None),  # its parent's row is gone (ADR-0024)
                (other, None, None),
            ]
        ]
        asyncio.run(
            run(
                "INSERT INTO identity_refresh_tokens "
                "(id, user_id, parent_id, jti_hash, expires_at, revoked_reason) "
                "VALUES (:id, :user, :parent, :jti, now() + interval '9 days', :reason)",
                *tokens,
            )
        )
        kept = "SELECT id, parent_id, jti_hash, expires_at, revoked_reason, created_at "
        kept += "FROM identity_refresh_tokens ORDER BY id"
        before = asyncio.run(run(kept))
        for _ in range(2):
            command.upgrade(config, "0027")
            sessions = asyncio.run(run("SELECT id, session_id FROM identity_refresh_tokens"))
            assert {row.id: row.session_id for row in sessions} == {
                **dict.fromkeys((root, middle, last, sibling), root),
                cut_off: cut_off,
                other: other,
            }
            assert asyncio.run(run(kept)) == before
            command.downgrade(config, "0026")
            assert asyncio.run(run(kept)) == before
    finally:
        command.upgrade(config, "head")
        asyncio.run(run("TRUNCATE identity_users CASCADE"))
