"""Postgres integration tests for background_jobs queue and worker runner."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select, text

from buddy_coach.core.jobs import (
    MAX_PAYLOAD_BYTES,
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
        assert await complete(session, first, claimed.attempts, START + timedelta(seconds=5))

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
        await session.commit()
        assert old_done is not None
        assert recent_done is not None

        for job_id, at in (
            (old_done, START - timedelta(days=20)),
            (recent_done, START - timedelta(days=2)),
        ):
            claimed = await claim_next(session, at)
            assert claimed is not None
            assert claimed.id == job_id
            assert await complete(session, job_id, claimed.attempts, at)
        old_pending = await enqueue(session, "demo.wait", {}, now=START - timedelta(days=20))
        await session.commit()
        assert old_pending is not None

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


def _context(app: FastAPI, http: httpx.AsyncClient, now: datetime) -> WorkerContext:
    return WorkerContext(
        database=app.state.db,
        settings=make_settings(database_url=app.state.settings.database_url),
        http=http,
        clock=lambda: now,
    )


async def _job(app: FastAPI, job_id: uuid.UUID | None) -> BackgroundJob:
    async with app.state.db.session_factory() as session:
        job = await session.get(BackgroundJob, job_id)
    assert job is not None
    return job


@pytest.mark.parametrize("slow_worker_fails", [False, True])
async def test_a_worker_that_lost_its_claim_changes_nothing(
    app: FastAPI, slow_worker_fails: bool
) -> None:
    """Worker A runs past the stale window and worker B takes the job over: A's late result must
    not touch B's claim, nor the job once B has finished it."""
    async with app.state.db.session_factory() as session:
        job_id = await enqueue(session, "slow.job", {}, now=START, max_attempts=3)
        await session.commit()
    a_started, a_may_end = asyncio.Event(), asyncio.Event()
    b_started, b_may_end = asyncio.Event(), asyncio.Event()

    async def handler_a(_: WorkerContext, __: dict[str, object]) -> None:
        a_started.set()
        await a_may_end.wait()
        if slow_worker_fails:
            raise RuntimeError("too late")

    async def handler_b(_: WorkerContext, __: dict[str, object]) -> None:
        b_started.set()
        await b_may_end.wait()

    later = START + timedelta(minutes=20)
    async with httpx.AsyncClient() as http, asyncio.timeout(30):
        worker_a = asyncio.create_task(
            run_once(_context(app, http, START), {"slow.job": handler_a})
        )
        await a_started.wait()
        worker_b = asyncio.create_task(
            run_once(_context(app, http, later), {"slow.job": handler_b})
        )
        await b_started.wait()

        a_may_end.set()
        assert await worker_a == {"lost": 1}
        job = await _job(app, job_id)
        assert (job.status, job.attempts, job.locked_at) == (JobStatus.RUNNING.value, 2, later)
        assert job.last_error is None

        b_may_end.set()
        assert await worker_b == {"done": 1}
    async with app.state.db.session_factory() as session:
        assert job_id is not None
        # Finished: neither the old claim nor the finished one can change it again.
        for attempts in (1, 2):
            assert await fail(session, job_id, attempts, 3, "TimeoutError", later) is None
            assert await complete(session, job_id, attempts, later) is False
    job = await _job(app, job_id)
    assert (job.status, job.last_error) == (JobStatus.DONE.value, None)


async def test_two_workers_never_claim_the_same_job(app: FastAPI) -> None:
    async with app.state.db.session_factory() as session:
        ids = {await enqueue(session, "demo.job", {}, now=START) for _ in range(10)}
        await session.commit()

    async def claim_all() -> list[uuid.UUID]:
        claimed = []
        async with app.state.db.session_factory() as session:
            while job := await claim_next(session, START):
                claimed.append(job.id)
        return claimed

    first, second = await asyncio.gather(claim_all(), claim_all())
    assert len(first) + len(second) == 10
    assert {*first, *second} == ids


async def test_claim_next_reads_the_row_again_in_a_session_that_knows_it(app: FastAPI) -> None:
    async with app.state.db.session_factory() as session:
        job_id = await enqueue(session, "demo.job", {}, now=START)
        await session.commit()
        first = await claim_next(session, START)
        assert first is not None
        async with app.state.db.session_factory() as other:
            again = await claim_next(other, START + timedelta(minutes=20))
            assert again is not None
            assert again.attempts == 2
        third = await claim_next(session, START + timedelta(minutes=40))
        assert third is not None
        assert (third.id, third.attempts) == (job_id, 3)


async def test_run_once_stops_between_jobs(app: FastAPI) -> None:
    stop = asyncio.Event()

    async def handler(_: WorkerContext, __: dict[str, object]) -> None:
        stop.set()

    async with app.state.db.session_factory() as session:
        for _ in range(2):
            await enqueue(session, "demo.job", {}, now=START)
        await session.commit()
    async with httpx.AsyncClient() as http:
        context = _context(app, http, START)
        # The job at work is finished, the next one stays for the next run.
        assert await run_once(context, {"demo.job": handler}, stop_event=stop) == {"done": 1}
        assert await run_once(context, {"demo.job": handler}, stop_event=stop) == {}
        stop.clear()
        assert await run_once(context, {"demo.job": handler}, stop_event=stop) == {"done": 1}


async def test_the_largest_valid_payload_fits_the_database_check(app: FastAPI) -> None:
    payload = {f"k{i}": "x" * 100 for i in range(4)}
    payload["last"] = "x" * (MAX_PAYLOAD_BYTES - len(json.dumps({**payload, "last": ""})))
    async with app.state.db.session_factory() as session:
        assert await enqueue(session, "demo.job", payload, now=START) is not None
        await session.commit()
        size = await session.scalar(text("SELECT octet_length(payload::text) FROM background_jobs"))
        assert size == MAX_PAYLOAD_BYTES
        with pytest.raises(ValueError, match="512"):
            await enqueue(
                session, "demo.job", {**payload, "last": payload["last"] + "x"}, now=START
            )


async def test_a_running_job_does_not_cover_a_new_request(app: FastAPI) -> None:
    async with app.state.db.session_factory() as session:
        first = await enqueue(session, "demo.job", {}, now=START, dedupe_key="k")
        await session.commit()
        running = await claim_next(session, START)
        assert running is not None
        second = await enqueue(session, "demo.job", {}, now=START, dedupe_key="k")
        third = await enqueue(session, "demo.job", {}, now=START, dedupe_key="k")
        await session.commit()
        assert second not in (None, first)
        assert third is None
        # The first one can still go back to waiting beside the second.
        assert await fail(session, running.id, 1, 5, "TimeoutError", START) is JobStatus.PENDING
