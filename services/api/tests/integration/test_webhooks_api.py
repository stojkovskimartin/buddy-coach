"""Integration tests for POST /api/v1/integrations/{provider}/webhook."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
from collections import Counter
from collections.abc import AsyncIterator
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core.deps import get_clock
from buddy_coach.core.jobs import enqueue
from buddy_coach.integrations.deps import get_provider_clients
from buddy_coach.integrations.domain import SYNC_ACCOUNT_JOB, Provider
from buddy_coach.integrations.webhooks import MAX_WEBHOOK_BYTES
from buddy_coach.integrations.withings import (
    MEASURE_URL,
    SIGNATURE_URL,
    SLEEP_URL,
    TOKEN_URL,
    WithingsClient,
)
from buddy_coach.worker import WorkerContext, default_handlers, run_once
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, make_settings, register_and_login

pytestmark = pytest.mark.integration

URL = "/api/v1/integrations"
REDIRECT = "http://localhost:5173/connections/callback"
START = datetime.now(UTC)  # of each test (see ``clock``)
WHOOP_SECRET = "whoop-test-secret"
POLAR_SECRET = "polar-test-secret"
WITHINGS_SECRET = "withings-test-token"


def _group(grpid: int, at: datetime, kg_grams: int) -> dict[str, Any]:
    return {
        "grpid": grpid,
        "attrib": 0,
        "date": int(at.timestamp()),
        "category": 1,
        "measures": [{"type": 1, "value": kg_grams, "unit": -3}],
    }


@dataclass
class FakeWithings:
    """Minimal Withings stub for webhook-triggered sync tests."""

    groups: list[dict[str, Any]] = field(default_factory=list)
    update_time: int = 1_800_000_000
    issued: int = 0
    calls: list[dict[str, str]] = field(default_factory=list)
    fails: bool = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        url = str(request.url)
        self.calls.append({"url": url, **form})
        if self.fails:
            return httpx.Response(500)
        if url == SIGNATURE_URL:
            return httpx.Response(200, json={"status": 0, "body": {"nonce": "the-nonce"}})
        if url == TOKEN_URL and form["action"] == "revoke":
            return httpx.Response(200, json={"status": 0, "body": {}})
        if url == TOKEN_URL:
            self.issued += 1
            return httpx.Response(
                200,
                json={
                    "status": 0,
                    "body": {
                        "userid": "42",
                        "access_token": f"access-{self.issued}",
                        "refresh_token": f"refresh-{self.issued}",
                        "expires_in": 10800,
                        "scope": "user.metrics,user.activity",
                        "token_type": "Bearer",
                    },
                },
            )
        if url == SLEEP_URL:
            body = {"series": [], "more": False, "offset": 0}
            return httpx.Response(200, json={"status": 0, "body": body})
        assert url == MEASURE_URL
        return httpx.Response(
            200,
            json={
                "status": 0,
                "body": {
                    "updatetime": self.update_time,
                    "timezone": "Europe/Zurich",
                    "measuregrps": self.groups,
                    "more": 0,
                    "offset": 0,
                },
            },
        )


@dataclass
class Clock:
    now: datetime

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def fake() -> FakeWithings:
    return FakeWithings()


@pytest.fixture
def clock() -> Clock:
    """Starts with each test, not with the import: sessions, and so "last seen", follow the real
    clock, which is far ahead late in a long run."""
    global START
    START = datetime.now(UTC)
    return Clock(START)


@pytest.fixture(autouse=True)
async def worker(app: FastAPI, fake: FakeWithings, clock: Clock) -> AsyncIterator[WorkerContext]:
    """The app set up for webhooks and automatic sync, and the worker's context beside it."""
    settings = app.state.settings
    app.state.settings = make_settings(
        database_url=settings.database_url,
        integrations_key=Fernet.generate_key().decode(),
        withings_client_id="client-id",
        withings_client_secret="client-secret",
        whoop_client_secret=WHOOP_SECRET,
        polar_webhook_secret=POLAR_SECRET,
        withings_webhook_secret=WITHINGS_SECRET,
        auto_sync_hours=6,
        auto_sync_providers="withings,whoop,polar",
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake.handler)) as http:
        withings = WithingsClient(http, "client-id", "client-secret", REDIRECT, now=clock)
        app.dependency_overrides[get_provider_clients] = lambda: {Provider.WITHINGS: withings}
        app.dependency_overrides[get_clock] = lambda: clock
        yield WorkerContext(app.state.db, app.state.settings, http, clock)
    app.dependency_overrides.clear()


def _whoop_headers(
    body: bytes, now: datetime, secret: str = WHOOP_SECRET, ts_ms: int | None = None
) -> dict[str, str]:
    value_ms = int(now.timestamp() * 1000) if ts_ms is None else ts_ms
    ts = str(value_ms)
    digest = hmac.new(secret.encode("utf-8"), ts.encode("ascii") + body, hashlib.sha256).digest()
    sig = base64.b64encode(digest).decode("ascii")
    return {
        "Content-Type": "application/json",
        "X-WHOOP-Signature": sig,
        "X-WHOOP-Signature-Timestamp": ts,
    }


def _polar_headers(body: bytes, secret: str = POLAR_SECRET) -> dict[str, str]:
    sig = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    return {"Content-Type": "application/json", "Polar-Webhook-Signature": sig}


async def _import(client: httpx.AsyncClient, headers: dict[str, str], *kinds: str) -> None:
    chosen = await client.put(f"{URL}/withings/imports", json={"imports": kinds}, headers=headers)
    assert chosen.status_code == 200


async def _connect_withings(client: httpx.AsyncClient, *, recovery: bool = False) -> dict[str, str]:
    headers = await register_and_login(client, "athlete@example.com")
    assert (
        await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    ).status_code == 200
    connect = await client.post(
        f"{URL}/withings/connect", json={"recovery": recovery}, headers=headers
    )
    assert connect.status_code == 200
    state = parse_qs(urlsplit(connect.json()["authorize_url"]).query)["state"][0]
    callback = await client.post(
        f"{URL}/withings/callback", json={"code": "the-code", "state": state}, headers=headers
    )
    assert callback.status_code == 200, callback.text
    return headers


async def _run_count(app: FastAPI) -> int:
    async with app.state.db.session_factory() as session:
        result = await session.execute(text("SELECT count(*) FROM integrations_sync_runs"))
        return int(result.scalar_one())


async def test_webhook_returns_503_when_secret_not_configured(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        whoop_client_secret=None,
        polar_webhook_secret=None,
        withings_webhook_secret=None,
    )
    for provider in ("whoop", "polar", "withings"):
        res = await client.post(f"{URL}/{provider}/webhook", content=b"{}")
        assert res.status_code == 503
        assert res.headers["content-type"] == "application/problem+json"
        problem = res.json()
        assert problem["type"] == "https://errors.buddy-coach.app/webhook_not_configured"
        assert (problem["status"], problem["code"]) == (503, "webhook_not_configured")


async def test_webhook_rejects_oversized_body_with_413(client: httpx.AsyncClient) -> None:
    body = b"x" * (MAX_WEBHOOK_BYTES + 1)
    res = await client.post(
        f"{URL}/polar/webhook",
        content=body,
        headers=_polar_headers(body),
    )
    assert res.status_code == 413


async def test_webhook_verifies_signatures_and_hides_account_existence(
    client: httpx.AsyncClient, clock: Clock
) -> None:
    whoop_body = json.dumps({"user_id": 1001, "type": "workout.updated"}).encode()
    assert (
        await client.post(
            f"{URL}/whoop/webhook",
            content=whoop_body,
            headers=_whoop_headers(whoop_body, clock.now, secret="wrong"),
        )
    ).status_code == 401

    stale_ms = int((clock.now.timestamp() - 400) * 1000)
    assert (
        await client.post(
            f"{URL}/whoop/webhook",
            content=whoop_body,
            headers=_whoop_headers(whoop_body, clock.now, ts_ms=stale_ms),
        )
    ).status_code == 401

    assert (
        await client.post(
            f"{URL}/polar/webhook",
            content=b'{"event":"EXERCISE","user_id":1}',
            headers={"Polar-Webhook-Signature": "bad"},
        )
    ).status_code == 401

    assert (
        await client.post(
            f"{URL}/withings/webhook?token=wrong",
            content=b"userid=1&appli=1",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
    ).status_code == 401

    # Valid signatures with no matching user (or Polar PING) -> 200 {"received": true}
    ok_whoop = await client.post(
        f"{URL}/whoop/webhook",
        content=whoop_body,
        headers=_whoop_headers(whoop_body, clock.now),
    )
    assert ok_whoop.status_code == 200
    assert ok_whoop.json() == {"received": True}

    ping_body = b'{"event":"PING","timestamp":"2026-12-31T12:00:00Z"}'
    ok_ping = await client.post(
        f"{URL}/polar/webhook",
        content=ping_body,
        headers=_polar_headers(ping_body),
    )
    assert ok_ping.status_code == 200
    assert ok_ping.json() == {"received": True}

    ok_withings = await client.post(
        f"{URL}/withings/webhook?token={WITHINGS_SECRET}",
        content=b"userid=9999&appli=1",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert ok_withings.status_code == 200
    assert ok_withings.json() == {"received": True}


async def _notify(client: httpx.AsyncClient) -> None:
    res = await client.post(
        f"{URL}/withings/webhook?token={WITHINGS_SECRET}",
        content=b"userid=42&appli=1",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert res.status_code == 200
    assert res.json() == {"received": True}


async def _work(worker: WorkerContext) -> Counter[str]:
    return await run_once(worker, default_handlers())


async def _waiting(app: FastAPI) -> list[datetime]:
    """When the waiting jobs are due."""
    async with app.state.db.session_factory() as session:
        rows = await session.execute(
            text("SELECT run_at FROM background_jobs WHERE status = 'pending' ORDER BY run_at")
        )
        return list(rows.scalars())


async def _weights(client: httpx.AsyncClient, headers: dict[str, str]) -> list[float]:
    body = (await client.get("/api/v1/body/weights", headers=headers)).json()
    return [w["weight_kg"] for w in body["weights"]]


async def test_webhook_queues_one_sync_that_the_worker_runs(
    app: FastAPI, client: httpx.AsyncClient, fake: FakeWithings, clock: Clock, worker: WorkerContext
) -> None:
    fake.groups = [_group(1, START - timedelta(hours=2), 78_400)]
    headers = await _connect_withings(client)
    clock.now = START + timedelta(minutes=15)
    fake.groups.append(_group(2, clock.now - timedelta(minutes=5), 78_100))
    calls = len(fake.calls)

    # A burst (or a replay) leaves one job, and the request never talks to the provider.
    await asyncio.gather(*(_notify(client) for _ in range(20)))
    assert await _waiting(app) == [clock.now]
    assert len(fake.calls) == calls

    assert await _work(worker) == {"done": 1}
    assert await _weights(client, headers) == [78.1, 78.4]


async def test_webhook_within_ten_minutes_of_a_sync_is_not_lost(
    app: FastAPI, client: httpx.AsyncClient, fake: FakeWithings, clock: Clock, worker: WorkerContext
) -> None:
    headers = await _connect_withings(client)
    clock.now = START + timedelta(minutes=3)
    fake.groups = [_group(1, clock.now, 78_400)]
    calls = len(fake.calls)
    await _notify(client)
    assert await _waiting(app) == [START + timedelta(minutes=10)]
    assert await _work(worker) == {}
    assert len(fake.calls) == calls

    clock.now = START + timedelta(minutes=10)
    assert await _work(worker) == {"done": 1}
    assert await _weights(client, headers) == [78.4]


@pytest.mark.parametrize("chosen_since", [False, True], ids=["same kinds", "sleep chosen since"])
async def test_webhook_job_waits_again_when_another_sync_came_first(
    app: FastAPI,
    client: httpx.AsyncClient,
    fake: FakeWithings,
    clock: Clock,
    worker: WorkerContext,
    chosen_since: bool,
) -> None:
    headers = await _connect_withings(client, recovery=True)
    await _import(client, headers, "weights")
    clock.now = START + timedelta(minutes=11)
    await _notify(client)
    synced = await client.post(f"{URL}/withings/sync", headers=headers)
    assert synced.json()["synced"] is True
    if chosen_since:  # a kind that may be read at once does not stand for the others
        await _import(client, headers, "weights", "recovery")
    fake.groups = [_group(1, clock.now, 78_400)]
    clock.now = START + timedelta(minutes=12)
    assert await _work(worker) == {"done": 1}
    assert await _waiting(app) == [START + timedelta(minutes=21)]

    clock.now = START + timedelta(minutes=21)
    assert await _work(worker) == {"done": 1}
    assert await _waiting(app) == []
    assert await _weights(client, headers) == [78.4]


async def test_webhook_during_the_running_job_queues_another(
    app: FastAPI, client: httpx.AsyncClient, clock: Clock, worker: WorkerContext
) -> None:
    await _connect_withings(client)
    clock.now = START + timedelta(minutes=15)
    await _notify(client)
    sync = default_handlers()[SYNC_ACCOUNT_JOB]

    async def interrupted(context: WorkerContext, payload: dict[str, Any]) -> None:
        await sync(context, payload)
        await _notify(client)

    assert await run_once(worker, {SYNC_ACCOUNT_JOB: interrupted}) == {"done": 1}
    assert await _waiting(app) == [START + timedelta(minutes=25)]


async def _delete_account(client: httpx.AsyncClient, headers: dict[str, str]) -> None:
    gone = await client.post(
        "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert gone.status_code == 204, gone.text


async def _job_users(app: FastAPI) -> list[str]:
    async with app.state.db.session_factory() as session:
        rows = await session.execute(text("SELECT payload->>'user_id' FROM background_jobs"))
        return list(rows.scalars())


async def test_deleting_the_account_deletes_its_jobs_in_every_state(
    app: FastAPI, client: httpx.AsyncClient, clock: Clock, worker: WorkerContext
) -> None:
    headers = await _connect_withings(client)
    me = (await client.get("/api/v1/users/me", headers=headers)).json()["id"]
    clock.now = START + timedelta(minutes=15)
    await _notify(client)
    assert await _work(worker) == {"done": 1}
    clock.now = START + timedelta(minutes=30)
    await _notify(client)
    async with app.state.db.session_factory() as session:
        await enqueue(session, SYNC_ACCOUNT_JOB, {"user_id": "someone-else"}, now=clock.now)
        await session.commit()
    assert sorted(await _job_users(app)) == sorted([me, me, "someone-else"])

    await _delete_account(client, headers)
    assert await _job_users(app) == ["someone-else"]


@pytest.mark.parametrize("fails", [False, True], ids=["done", "retried"])
async def test_deleting_the_account_deletes_the_job_being_run(
    app: FastAPI, client: httpx.AsyncClient, clock: Clock, worker: WorkerContext, fails: bool
) -> None:
    headers = await _connect_withings(client)
    clock.now = START + timedelta(minutes=15)
    await _notify(client)
    sync = default_handlers()[SYNC_ACCOUNT_JOB]

    async def interrupted(context: WorkerContext, payload: dict[str, Any]) -> None:
        await _delete_account(client, headers)
        await sync(context, payload)
        if fails:
            raise RuntimeError("network")

    assert await run_once(worker, {SYNC_ACCOUNT_JOB: interrupted}) == {"lost": 1}
    assert await _job_users(app) == []


async def test_a_webhook_in_flight_leaves_no_job_of_a_deleted_account(
    app: FastAPI, client: httpx.AsyncClient, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await _connect_withings(client)
    clock.now = START + timedelta(minutes=15)
    written, go = asyncio.Event(), asyncio.Event()

    async def held(*args: Any, **kwargs: Any) -> Any:
        job = await enqueue(*args, **kwargs)
        written.set()
        await go.wait()
        return job

    monkeypatch.setattr("buddy_coach.integrations.service.enqueue", held)
    webhook = asyncio.create_task(_notify(client))
    await asyncio.wait_for(written.wait(), 20)
    deletion = asyncio.create_task(_delete_account(client, headers))
    await asyncio.wait({deletion}, timeout=2)  # waits for the webhook, or is done without it
    go.set()
    await asyncio.wait_for(asyncio.gather(webhook, deletion), 20)
    assert await _job_users(app) == []


@pytest.mark.parametrize(
    "off", [{"auto_sync_hours": 0}, {"auto_sync_providers": ["whoop"]}], ids=["hours", "providers"]
)
async def test_webhook_does_nothing_where_automatic_sync_is_off(
    app: FastAPI,
    client: httpx.AsyncClient,
    fake: FakeWithings,
    clock: Clock,
    worker: WorkerContext,
    off: dict[str, Any],
) -> None:
    await _connect_withings(client)
    clock.now = START + timedelta(minutes=15)
    await _notify(client)  # queued while it was on
    calls = len(fake.calls)
    settings = app.state.settings.model_copy(update=off)
    assert await _work(replace(worker, settings=settings)) == {"done": 1}
    app.state.settings = settings
    await _notify(client)
    assert await _waiting(app) == []
    assert len(fake.calls) == calls


async def test_webhook_syncs_only_for_athletes_who_use_the_app(
    client: httpx.AsyncClient, fake: FakeWithings, clock: Clock, worker: WorkerContext
) -> None:
    await _connect_withings(client)
    calls = len(fake.calls)
    clock.now = START + timedelta(days=4)  # Withings: seen in the last 3 days
    await _notify(client)
    assert await _work(worker) == {"done": 1}
    assert len(fake.calls) == calls


async def test_webhook_does_not_shorten_the_wait_after_a_failure(
    app: FastAPI, client: httpx.AsyncClient, fake: FakeWithings, clock: Clock, worker: WorkerContext
) -> None:
    headers = await _connect_withings(client)
    fake.fails = True
    clock.now = START + timedelta(minutes=15)
    await _notify(client)
    assert await _work(worker) == {"done": 1}  # recorded in the account's history
    runs = (await client.get(f"{URL}/withings/runs", headers=headers)).json()
    assert [r["outcome"] for r in runs] == ["failed", "ok"]
    calls = len(fake.calls)

    clock.now = START + timedelta(minutes=30)
    await _notify(client)
    assert await _work(worker) == {"done": 1}
    assert len(fake.calls) == calls
    assert await _run_count(app) == 2


async def test_webhook_skips_paused_and_unconsented_users(
    app: FastAPI, client: httpx.AsyncClient, fake: FakeWithings, clock: Clock, worker: WorkerContext
) -> None:
    fake.groups = [_group(1, START - timedelta(hours=2), 78_400)]
    headers = await _connect_withings(client)

    # Paused connection -> zero provider calls, zero new sync runs.
    assert (
        await client.put(f"{URL}/withings/imports", json={"imports": []}, headers=headers)
    ).status_code == 200
    clock.now = START + timedelta(minutes=15)
    calls_before = len(fake.calls)
    runs_before = await _run_count(app)

    await _notify(client)
    assert await _work(worker) == {"done": 1}
    assert len(fake.calls) == calls_before
    assert await _run_count(app) == runs_before

    # Unpaused, then health-data consent withdrawn -> still skipped.
    assert (
        await client.put(f"{URL}/withings/imports", json={"imports": ["weights"]}, headers=headers)
    ).status_code == 200
    assert (
        await client.put(
            "/api/v1/privacy/consents/health_data",
            json={"granted": False},
            headers=headers,
        )
    ).status_code == 200
    clock.now = START + timedelta(minutes=30)

    await _notify(client)
    assert await _work(worker) == {"done": 1}
    assert len(fake.calls) == calls_before
    assert await _run_count(app) == runs_before
