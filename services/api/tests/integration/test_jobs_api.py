"""Postgres integration tests for background_jobs queue and worker runner."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select

from buddy_coach.core.jobs import (
    BackgroundJob,
    JobStatus,
    claim_next,
    complete,
    enqueue,
    fail,
    purge_finished,
)
from buddy_coach.worker import PermanentJobError, WorkerContext, run_once
from tests.support import make_settings

pytestmark = pytest.mark.integration

START = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)


async def test_enqueue_dedupe_and_reenqueue_after_done(app: FastAPI) -> None:
    async with app.state.db.session_factory() as session:
        first = await enqueue(
            session, "demo.job", {"k": "1"}, now=START, dedupe_key="sync:u1:withings"
        )
        await session.commit()
        dup = await enqueue(
            session, "demo.job", {"k": "1"}, now=START, dedupe_key="sync:u1:withings"
        )
        await session.commit()
        assert first is not None
        assert dup is None

        claimed = await claim_next(session, START)
        assert claimed is not None
        assert claimed.id == first
        await complete(session, first, START + timedelta(seconds=5))

        again = await enqueue(
            session,
            "demo.job",
            {"k": "2"},
            now=START + timedelta(seconds=10),
            dedupe_key="sync:u1:withings",
        )
        await session.commit()
        assert again is not None
        assert again != first


async def test_claim_next_reaps_poisoned_stale_jobs_and_reclaims_retryable(app: FastAPI) -> None:
    async with app.state.db.session_factory() as session:
        poisoned_id = await enqueue(session, "demo.poison", {}, now=START, max_attempts=1)
        retry_id = await enqueue(
            session, "demo.retry", {}, now=START + timedelta(seconds=1), max_attempts=2
        )
        await session.commit()
        assert poisoned_id is not None
        assert retry_id is not None

        first = await claim_next(session, START + timedelta(seconds=2))
        second = await claim_next(session, START + timedelta(seconds=2))
        assert first is not None
        assert first.id == poisoned_id
        assert second is not None
        assert second.id == retry_id

        # Advance past 15-minute stale window: poisoned is dead-lettered, retryable is reclaimed.
        reclaimed = await claim_next(session, START + timedelta(minutes=20))
        assert reclaimed is not None
        assert reclaimed.id == retry_id
        assert reclaimed.attempts == 2

        poisoned = await session.get(BackgroundJob, poisoned_id, populate_existing=True)
        assert poisoned is not None
        assert poisoned.status == JobStatus.FAILED.value
        assert poisoned.last_error == "worker_crash_or_timeout"
        assert poisoned.locked_at is None


async def test_fail_backs_off_then_dead_letters(app: FastAPI) -> None:
    async with app.state.db.session_factory() as session:
        job_id = await enqueue(session, "demo.job", {}, now=START, max_attempts=2)
        await session.commit()
        assert job_id is not None

        c1 = await claim_next(session, START)
        assert c1 is not None
        assert c1.attempts == 1
        s1 = await fail(session, job_id, c1.attempts, c1.max_attempts, "TimeoutError", START)
        assert s1 is JobStatus.PENDING
        # Not yet due 10 seconds later (30s backoff).
        assert await claim_next(session, START + timedelta(seconds=10)) is None

        c2 = await claim_next(session, START + timedelta(seconds=31))
        assert c2 is not None
        assert c2.attempts == 2
        s2 = await fail(
            session,
            job_id,
            c2.attempts,
            c2.max_attempts,
            "TimeoutError",
            START + timedelta(seconds=31),
        )
        assert s2 is JobStatus.FAILED
        assert await claim_next(session, START + timedelta(hours=2)) is None


async def test_purge_finished_removes_only_old_done_and_failed(app: FastAPI) -> None:
    async with app.state.db.session_factory() as session:
        old_done = await enqueue(session, "demo.old", {}, now=START - timedelta(days=20))
        recent_done = await enqueue(session, "demo.new", {}, now=START - timedelta(days=2))
        old_pending = await enqueue(session, "demo.wait", {}, now=START - timedelta(days=20))
        await session.commit()
        assert old_done is not None
        assert recent_done is not None
        assert old_pending is not None

        await complete(session, old_done, START - timedelta(days=20))
        await complete(session, recent_done, START - timedelta(days=2))

        removed = await purge_finished(session, START - timedelta(days=14))
        assert removed == 1
        remaining = set((await session.execute(select(BackgroundJob.id))).scalars().all())
        assert remaining == {recent_done, old_pending}


async def test_worker_run_once_handles_unknown_permanent_retry_and_skip(app: FastAPI) -> None:
    calls = 0

    async def transient_handler(_: WorkerContext, __: dict[str, object]) -> None:
        nonlocal calls
        calls += 1
        raise RuntimeError("temporary outage")

    async def permanent_handler(_: WorkerContext, __: dict[str, object]) -> None:
        raise PermanentJobError("bad_input")

    async def ok_handler(_: WorkerContext, __: dict[str, object]) -> None:
        return None

    async with app.state.db.session_factory() as session:
        await enqueue(session, "missing.kind", {}, now=START)
        await enqueue(session, "bad.job", {}, now=START)
        await enqueue(session, "retry.job", {}, now=START, max_attempts=3)
        await enqueue(session, "ok.job", {"user_id": str(uuid.uuid4())}, now=START)
        await session.commit()

    async with httpx.AsyncClient() as http:
        context = WorkerContext(
            database=app.state.db,
            settings=make_settings(database_url=app.state.settings.database_url),
            http=http,
            clock=lambda: START,
        )
        counts = await run_once(
            context,
            {
                "bad.job": permanent_handler,
                "retry.job": transient_handler,
                "ok.job": ok_handler,
            },
        )
    assert counts["done"] == 1
    assert counts["retried"] == 1
    assert counts["failed"] == 2
    assert calls == 1
