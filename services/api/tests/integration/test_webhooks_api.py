"""Integration tests for POST /api/v1/integrations/{provider}/webhook."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.core.deps import get_clock
from buddy_coach.integrations.deps import get_provider_clients
from buddy_coach.integrations.domain import Provider
from buddy_coach.integrations.webhooks import MAX_WEBHOOK_BYTES
from buddy_coach.integrations.withings import (
    MEASURE_URL,
    SIGNATURE_URL,
    TOKEN_URL,
    WithingsClient,
)
from tests.support import VALID_PROFILE, make_settings, register_and_login

pytestmark = pytest.mark.integration

URL = "/api/v1/integrations"
REDIRECT = "http://localhost:5173/connections/callback"
START = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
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

    def handler(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        url = str(request.url)
        self.calls.append({"url": url, **form})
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
                        "scope": "user.metrics",
                        "token_type": "Bearer",
                    },
                },
            )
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
    now: datetime = START

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def fake() -> FakeWithings:
    return FakeWithings()


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture(autouse=True)
async def webhook_app(app: FastAPI, fake: FakeWithings, clock: Clock) -> AsyncIterator[None]:
    settings = app.state.settings
    app.state.settings = make_settings(
        database_url=settings.database_url,
        integrations_key=Fernet.generate_key().decode(),
        withings_client_id="client-id",
        withings_client_secret="client-secret",
        whoop_client_secret=WHOOP_SECRET,
        polar_webhook_secret=POLAR_SECRET,
        withings_webhook_secret=WITHINGS_SECRET,
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake.handler)) as http:
        withings = WithingsClient(http, "client-id", "client-secret", REDIRECT, now=clock)
        app.dependency_overrides[get_provider_clients] = lambda: {Provider.WITHINGS: withings}
        app.dependency_overrides[get_clock] = lambda: clock
        yield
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


async def _connect_withings(client: httpx.AsyncClient) -> dict[str, str]:
    headers = await register_and_login(client, "athlete@example.com")
    assert (
        await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    ).status_code == 200
    connect = await client.post(f"{URL}/withings/connect", headers=headers)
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


async def test_withings_webhook_triggers_background_sync(
    client: httpx.AsyncClient, fake: FakeWithings, clock: Clock
) -> None:
    fake.groups = [_group(1, START - timedelta(hours=2), 78_400)]
    headers = await _connect_withings(client)

    clock.now = START + timedelta(minutes=15)
    fake.update_time += 600
    fake.groups.append(_group(2, clock.now - timedelta(minutes=5), 78_100))
    calls_before = len(fake.calls)

    res = await client.post(
        f"{URL}/withings/webhook?token={WITHINGS_SECRET}",
        content=b"userid=42&appli=1",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert res.status_code == 200
    assert res.json() == {"received": True}
    assert len(fake.calls) > calls_before

    weights = (await client.get("/api/v1/body/weights", headers=headers)).json()["weights"]
    assert [(w["source"], w["weight_kg"]) for w in weights] == [
        ("withings", 78.1),
        ("withings", 78.4),
    ]


async def test_withings_webhook_skips_paused_and_unconsented_users(
    app: FastAPI, client: httpx.AsyncClient, fake: FakeWithings, clock: Clock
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

    res = await client.post(
        f"{URL}/withings/webhook?token={WITHINGS_SECRET}",
        content=b"userid=42&appli=1",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert res.status_code == 200
    assert res.json() == {"received": True}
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

    res = await client.post(
        f"{URL}/withings/webhook?token={WITHINGS_SECRET}",
        content=b"userid=42&appli=1",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert res.status_code == 200
    assert res.json() == {"received": True}
    assert len(fake.calls) == calls_before
    assert await _run_count(app) == runs_before
