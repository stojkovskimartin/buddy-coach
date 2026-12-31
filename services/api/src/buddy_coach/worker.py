"""Background job worker for the Postgres-backed ``background_jobs`` queue.

Run ``python -m buddy_coach.worker [--once] [--poll-seconds 5]`` with the API's environment.
In production buddy-worker.timer runs ``--once`` inside the API container (docs/hosting.md).
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import logging
import math
import signal
import sys
import uuid
from collections import Counter
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import httpx

from buddy_coach.consent.service import ConsentService
from buddy_coach.core.config import Settings, get_settings
from buddy_coach.core.db import Database
from buddy_coach.core.deps import Clock, get_clock
from buddy_coach.core.errors import DomainError
from buddy_coach.core.events import InProcessEventBus
from buddy_coach.core.jobs import (
    DEFAULT_STALE_AFTER,
    JobStatus,
    claim_next,
    complete,
    fail,
)
from buddy_coach.core.logging import configure_logging
from buddy_coach.identity.service import IdentityService
from buddy_coach.integrations.deps import build_integrations_service, build_provider_clients
from buddy_coach.integrations.domain import SYNC_ACCOUNT_JOB, Provider

logger = logging.getLogger(__name__)

PROVIDER_TIMEOUT = httpx.Timeout(10.0, connect=5.0)


class PermanentJobError(Exception):
    """Raised when a job cannot succeed on retry (e.g. malformed payload)."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code[:64]


@dataclass(frozen=True)
class WorkerContext:
    """Shared runtime dependencies reused across jobs."""

    database: Database
    settings: Settings
    http: httpx.AsyncClient
    clock: Clock


JobHandler = Callable[[WorkerContext, dict[str, Any]], Awaitable[None]]


def parse_sync_payload(payload: Mapping[str, Any]) -> tuple[uuid.UUID, Provider]:
    """Validate and extract ``(user_id, provider)`` from a sync job payload."""
    raw_user = payload.get("user_id")
    raw_provider = payload.get("provider")
    if not isinstance(raw_user, str) or not isinstance(raw_provider, str):
        raise PermanentJobError("invalid_payload")
    try:
        user_id = uuid.UUID(raw_user)
        provider = Provider(raw_provider)
    except ValueError as exc:
        raise PermanentJobError("invalid_payload") from exc
    return user_id, provider


async def _handle_sync_account(context: WorkerContext, payload: dict[str, Any]) -> None:
    """Sync one connected account. An expected failure completes the job: it is in the account's
    sync history, and the hourly automatic sync tries again (ADR-0029)."""
    user_id, provider = parse_sync_payload(payload)
    clients = build_provider_clients(context.settings, context.http, context.clock)
    if provider not in clients:
        logger.info(
            "worker_sync_skipped", extra={"provider": provider.value, "code": "unconfigured"}
        )
        return
    try:
        async with context.database.session_factory() as session:
            events = InProcessEventBus()
            service = build_integrations_service(
                session,
                events,
                context.clock,
                context.settings,
                clients,
                ConsentService(session, now=context.clock),
            )
            identity = IdentityService(session, context.settings, events)
            last_seen = await identity.last_seen(user_id)
            await service.sync_from_webhook(user_id, provider, last_seen)
    except DomainError as exc:
        logger.info(
            "worker_sync_skipped",
            extra={"provider": provider.value, "code": exc.code},
        )


def default_handlers() -> dict[str, JobHandler]:
    """Built-in job handlers registered by the worker CLI."""
    return {SYNC_ACCOUNT_JOB: _handle_sync_account}


def _outcome(kind: str, saved: JobStatus | None) -> str:
    """The count a job goes to; ``None`` means that another worker took the job over."""
    if saved is None:
        logger.warning("worker_claim_lost", extra={"kind": kind})
        return "lost"
    return {JobStatus.DONE: "done", JobStatus.PENDING: "retried"}.get(saved, "failed")


async def run_once(
    context: WorkerContext,
    handlers: Mapping[str, JobHandler],
    *,
    stop_event: asyncio.Event | None = None,
    stale_after: timedelta = DEFAULT_STALE_AFTER,
) -> Counter[str]:
    """Drain all currently due jobs, or until ``stop_event`` is set (the job at work is finished),
    and return counts by outcome: ``done``, ``retried``, ``failed``, or ``lost`` when the job ran
    past ``stale_after`` and is no longer this worker's."""
    counts: Counter[str] = Counter()
    while stop_event is None or not stop_event.is_set():
        async with context.database.session_factory() as session:
            job = await claim_next(session, context.clock(), stale_after=stale_after)
        if job is None:
            break
        handler = handlers.get(job.kind)
        if handler is None:
            async with context.database.session_factory() as session:
                saved = await fail(
                    session,
                    job.id,
                    job.attempts,
                    job.max_attempts,
                    "unknown_job_kind",
                    context.clock(),
                    permanent=True,
                )
            counts[_outcome(job.kind, saved)] += 1
            continue
        try:
            await handler(context, dict(job.payload))
        except PermanentJobError as exc:
            async with context.database.session_factory() as session:
                saved = await fail(
                    session,
                    job.id,
                    job.attempts,
                    job.max_attempts,
                    exc.code,
                    context.clock(),
                    permanent=True,
                )
            counts[_outcome(job.kind, saved)] += 1
            logger.warning("worker_job_failed", extra={"kind": job.kind, "error": exc.code})
        except Exception as exc:
            error_type = type(exc).__name__
            async with context.database.session_factory() as session:
                saved = await fail(
                    session,
                    job.id,
                    job.attempts,
                    job.max_attempts,
                    error_type,
                    context.clock(),
                )
            counts[_outcome(job.kind, saved)] += 1
            logger.warning("worker_job_error", extra={"kind": job.kind, "error": error_type})
        else:
            async with context.database.session_factory() as session:
                completed = await complete(session, job.id, job.attempts, context.clock())
            counts[_outcome(job.kind, JobStatus.DONE if completed else None)] += 1
    return counts


async def run_loop(
    context: WorkerContext,
    handlers: Mapping[str, JobHandler],
    *,
    poll_seconds: float = 5.0,
    stop_event: asyncio.Event | None = None,
    stale_after: timedelta = DEFAULT_STALE_AFTER,
) -> None:
    """Poll for due jobs until ``stop_event`` is set, finishing any in-flight job cleanly."""
    stop = stop_event or asyncio.Event()
    while not stop.is_set():
        await run_once(context, handlers, stop_event=stop, stale_after=stale_after)
        try:
            await asyncio.wait_for(stop.wait(), timeout=poll_seconds)
        except TimeoutError:
            continue


async def _run_cli(once: bool, poll_seconds: float, settings: Settings) -> Counter[str]:
    database = Database(settings.database_url, pool_size=1, max_overflow=0)
    handlers = default_handlers()
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        with contextlib.suppress(NotImplementedError):  # Windows event loop
            loop.add_signal_handler(sig, stop.set)
    try:
        async with httpx.AsyncClient(timeout=PROVIDER_TIMEOUT) as http:
            context = WorkerContext(
                database=database, settings=settings, http=http, clock=get_clock()
            )
            if once:
                return await run_once(context, handlers, stop_event=stop)
            await run_loop(context, handlers, poll_seconds=poll_seconds, stop_event=stop)
            return Counter()
    finally:
        await database.dispose()


def main() -> None:
    """Command line entry point."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--once", action="store_true", help="Drain due jobs and exit; 1 when one failed for good."
    )
    parser.add_argument(
        "--poll-seconds", type=float, default=5.0, help="Idle sleep between polls (default: 5)."
    )
    args = parser.parse_args()
    if not math.isfinite(args.poll_seconds) or args.poll_seconds <= 0:
        parser.error("--poll-seconds must be a positive, finite number")
    configure_logging("INFO", sys.stderr)
    counts = asyncio.run(_run_cli(args.once, args.poll_seconds, get_settings()))
    if args.once:
        print(
            f"worker: {counts['done']} done, {counts['retried']} retried, "
            f"{counts['failed']} failed, {counts['lost']} lost"
        )
        if counts["failed"]:
            raise SystemExit(1)  # the timer's unit shows it


if __name__ == "__main__":
    main()
