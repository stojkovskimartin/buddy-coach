"""Postgres-backed background job queue (zero Redis, zero health data in payloads).

Payloads carry opaque IDs only (never tokens, free text, or health values). Because
``background_jobs`` has no ``user_id`` column, ``maintenance.sweep_orphans`` skips it: a payload
that names a user has their id under ``user_id``, and the account deletion removes those jobs with
``delete_user_jobs``.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Index,
    Integer,
    String,
    Uuid,
    and_,
    delete,
    or_,
    select,
    text,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.core.db import Base, TimestampMixin

DEFAULT_STALE_AFTER = timedelta(minutes=15)
"""Matches multi-step ``AUTO_CALL_LIMIT`` syncs so live jobs are not reclaimed prematurely."""
MAX_PAYLOAD_BYTES = 512
ACTIVE_DEDUPE_WHERE = "dedupe_key IS NOT NULL AND status IN ('pending', 'running')"
BACKOFF_BASE_SECONDS = 30
BACKOFF_MAX_SECONDS = 3600
FINISHED_RETENTION = timedelta(days=14)


class JobStatus(StrEnum):
    """Lifecycle states of a queued job."""

    PENDING = "pending"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"


class BackgroundJob(TimestampMixin, Base):
    """One queued background job persisted in PostgreSQL."""

    __tablename__ = "background_jobs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'running', 'done', 'failed')",
            name="status_valid",
        ),
        CheckConstraint(
            "attempts >= 0 AND max_attempts >= 1",
            name="attempts_valid",
        ),
        CheckConstraint(
            "jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 512",
            name="payload_bounded",
        ),
        Index(
            "uq_background_jobs_active_dedupe",
            "dedupe_key",
            unique=True,
            postgresql_where=text(ACTIVE_DEDUPE_WHERE),
        ),
        Index(
            "ix_background_jobs_pending_run_at",
            "run_at",
            "id",
            postgresql_where=text("status = 'pending'"),
        ),
        Index(
            "ix_background_jobs_running_locked_at",
            "locked_at",
            postgresql_where=text("status = 'running'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(48), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=JobStatus.PENDING.value)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    run_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(String(64))
    dedupe_key: Mapped[str | None] = mapped_column(String(128))


def validate_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Ensure a job payload is a small flat dict of primitive values."""
    if not isinstance(payload, dict):
        msg = "Job payload must be a dict."
        raise ValueError(msg)
    for key, value in payload.items():
        if not isinstance(key, str) or not key or len(key) > 64:
            msg = "Job payload keys must be non-empty strings up to 64 characters."
            raise ValueError(msg)
        if not (value is None or isinstance(value, (str, int, float, bool))):
            msg = "Job payload values must be JSON primitives."
            raise ValueError(msg)
        if isinstance(value, str) and len(value) > 128:
            msg = "Job payload string values must be at most 128 characters."
            raise ValueError(msg)
    # Default separators: the database checks the size of its own text form, which has spaces.
    encoded = json.dumps(payload, allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_PAYLOAD_BYTES:
        msg = f"Job payload exceeds {MAX_PAYLOAD_BYTES} bytes."
        raise ValueError(msg)
    return dict(payload)


def backoff_seconds(attempts: int) -> int:
    """Exponential retry delay capped at one hour."""
    exponent = max(0, attempts - 1)
    return int(min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * (2**exponent)))


async def enqueue(
    session: AsyncSession,
    kind: str,
    payload: dict[str, Any],
    *,
    now: datetime,
    run_at: datetime | None = None,
    max_attempts: int = 5,
    dedupe_key: str | None = None,
) -> uuid.UUID | None:
    """Enqueue a job; returns its id, or ``None`` if a job with this ``dedupe_key`` is still
    waiting to start. A claimed job no longer holds its key: what happens while it runs may need
    another run."""
    clean_payload = validate_payload(payload)
    if not kind or len(kind) > 48:
        msg = "Job kind must be 1-48 characters."
        raise ValueError(msg)
    if max_attempts < 1:
        msg = "max_attempts must be >= 1."
        raise ValueError(msg)
    if dedupe_key is not None and len(dedupe_key) > 128:
        msg = "dedupe_key must be at most 128 characters."
        raise ValueError(msg)
    job_id = uuid.uuid4()
    stmt = (
        pg_insert(BackgroundJob)
        .values(
            id=job_id,
            kind=kind,
            payload=clean_payload,
            status=JobStatus.PENDING.value,
            attempts=0,
            max_attempts=max_attempts,
            run_at=run_at or now,
            locked_at=None,
            last_error=None,
            dedupe_key=dedupe_key,
            created_at=now,
            updated_at=now,
        )
        .on_conflict_do_nothing(
            index_elements=["dedupe_key"],
            index_where=text(ACTIVE_DEDUPE_WHERE),
        )
        .returning(BackgroundJob.id)
    )
    result = await session.execute(stmt)
    return result.scalar_one_or_none()


async def claim_next(
    session: AsyncSession,
    now: datetime,
    *,
    stale_after: timedelta = DEFAULT_STALE_AFTER,
) -> BackgroundJob | None:
    """Reap poisoned stale jobs, then atomically claim one due job and commit immediately.

    Committing before returning ensures no row lock or idle transaction stays open while a
    handler makes external HTTP calls. Every claim raises ``attempts``, so the job's id and
    ``attempts`` together name this claim for ``complete`` and ``fail``.
    """
    stale_before = now - stale_after
    # First dead-letter stale running jobs that already hit max_attempts (prevents crash loops).
    await session.execute(
        update(BackgroundJob)
        .where(
            BackgroundJob.status == JobStatus.RUNNING.value,
            BackgroundJob.locked_at.is_not(None),
            BackgroundJob.locked_at < stale_before,
            BackgroundJob.attempts >= BackgroundJob.max_attempts,
        )
        .values(
            status=JobStatus.FAILED.value,
            locked_at=None,
            last_error="worker_crash_or_timeout",
            updated_at=now,
        )
    )
    eligible = (
        select(BackgroundJob)
        .where(
            or_(
                and_(
                    BackgroundJob.status == JobStatus.PENDING.value,
                    BackgroundJob.run_at <= now,
                ),
                and_(
                    BackgroundJob.status == JobStatus.RUNNING.value,
                    BackgroundJob.locked_at.is_not(None),
                    BackgroundJob.locked_at < stale_before,
                ),
            ),
            BackgroundJob.attempts < BackgroundJob.max_attempts,
        )
        .order_by(BackgroundJob.run_at.asc(), BackgroundJob.id.asc())
        .limit(1)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)  # the row as it is now, not as read before
    )
    job = (await session.execute(eligible)).scalar_one_or_none()
    if job is None:
        await session.commit()
        return None
    job.status = JobStatus.RUNNING.value
    job.attempts += 1
    job.locked_at = now
    job.dedupe_key = None  # from here on a new request needs a job of its own
    job.updated_at = now
    await session.commit()
    return job


async def _finish_claim(
    session: AsyncSession, job_id: uuid.UUID, attempts: int, values: dict[str, Any]
) -> bool:
    """Change and commit a job only while it is running under the claim that ``attempts`` names."""
    result = await session.execute(
        update(BackgroundJob)
        .where(
            BackgroundJob.id == job_id,
            BackgroundJob.status == JobStatus.RUNNING.value,
            BackgroundJob.attempts == attempts,
        )
        .values(**values)
        .returning(BackgroundJob.id)
    )
    changed = result.scalar_one_or_none() is not None
    await session.commit()
    return changed


async def complete(session: AsyncSession, job_id: uuid.UUID, attempts: int, now: datetime) -> bool:
    """Mark a claimed job as completed; False (nothing changed) when the claim was lost."""
    return await _finish_claim(
        session,
        job_id,
        attempts,
        {"status": JobStatus.DONE.value, "locked_at": None, "updated_at": now},
    )


async def fail(
    session: AsyncSession,
    job_id: uuid.UUID,
    attempts: int,
    max_attempts: int,
    error_code: str,
    now: datetime,
    *,
    permanent: bool = False,
) -> JobStatus | None:
    """Reschedule a transient failure with backoff, or dead-letter permanently; ``None`` (nothing
    changed) when the claim was lost."""
    safe_error = (error_code or "error")[:64]
    if permanent or attempts >= max_attempts:
        next_status = JobStatus.FAILED
        values: dict[str, Any] = {
            "status": next_status.value,
            "locked_at": None,
            "last_error": safe_error,
            "updated_at": now,
        }
    else:
        next_status = JobStatus.PENDING
        values = {
            "status": next_status.value,
            "locked_at": None,
            "last_error": safe_error,
            "run_at": now + timedelta(seconds=backoff_seconds(attempts)),
            "updated_at": now,
        }
    return next_status if await _finish_claim(session, job_id, attempts, values) else None


async def delete_user_jobs(session: AsyncSession, user_id: uuid.UUID) -> None:
    """Delete every job whose payload names the user, also one being run: its worker then finds the
    claim gone and saves nothing. Joins the caller's transaction (no commit)."""
    await session.execute(
        delete(BackgroundJob).where(BackgroundJob.payload["user_id"].astext == str(user_id))
    )


async def purge_finished(session: AsyncSession, before: datetime) -> int:
    """Delete done/failed jobs last updated before ``before``; commits and returns count."""
    result = await session.execute(
        delete(BackgroundJob).where(
            BackgroundJob.status.in_([JobStatus.DONE.value, JobStatus.FAILED.value]),
            BackgroundJob.updated_at < before,
        )
    )
    await session.commit()
    return int(result.rowcount or 0)  # type: ignore[attr-defined]
