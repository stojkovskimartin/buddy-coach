"""Revoking at Withings against a scripted Withings: no real calls."""

from __future__ import annotations

import hashlib
import hmac
from datetime import UTC, datetime
from urllib.parse import parse_qs

import httpx
import pytest

from buddy_coach.integrations.domain import ProviderError
from buddy_coach.integrations.http import MAX_RESPONSE_BYTES
from buddy_coach.integrations.withings import SIGNATURE_URL, TOKEN_URL, WithingsClient

SECRET = "client-secret"
NOW = datetime(2026, 12, 21, 12, 0, tzinfo=UTC)


def _sign(*values: str) -> str:
    return hmac.new(SECRET.encode(), ",".join(values).encode(), hashlib.sha256).hexdigest()


class FakeWithings:
    def __init__(self, nonce_status: int = 0, revoke_status: int = 0) -> None:
        self.nonce_status = nonce_status
        self.revoke_status = revoke_status
        self.calls: list[dict[str, str]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        self.calls.append({"url": str(request.url), **form})
        if str(request.url) == SIGNATURE_URL:
            body = {"nonce": "the-nonce"} if self.nonce_status == 0 else {}
            return httpx.Response(200, json={"status": self.nonce_status, "body": body})
        return httpx.Response(200, json={"status": self.revoke_status, "body": {}})


def _client(fake: FakeWithings) -> WithingsClient:
    http = httpx.AsyncClient(transport=httpx.MockTransport(fake.handler))
    return WithingsClient(http, "client-id", SECRET, "http://localhost/callback", now=lambda: NOW)


async def test_revoking_signs_a_nonce_request_then_the_revoke_for_the_user() -> None:
    fake = FakeWithings()

    await _client(fake).revoke("access", "363")

    nonce, revoke = fake.calls
    assert nonce["url"] == SIGNATURE_URL
    assert (nonce["action"], nonce["client_id"]) == ("getnonce", "client-id")
    assert nonce["timestamp"] == str(int(NOW.timestamp()))  # the injected clock
    assert nonce["signature"] == _sign("getnonce", "client-id", nonce["timestamp"])
    assert revoke == {
        "url": TOKEN_URL,
        "action": "revoke",
        "client_id": "client-id",
        "nonce": "the-nonce",
        "signature": _sign("revoke", "client-id", "the-nonce"),
        "userid": "363",
    }
    assert "access" not in str(fake.calls)  # the token is not part of a revoke


@pytest.mark.parametrize("user_id", [None, "", "12; drop", "١٢٣"])  # Arabic-Indic digits
async def test_without_a_withings_user_id_nothing_is_called(user_id: str | None) -> None:
    fake = FakeWithings()
    await _client(fake).revoke("access", user_id)
    assert fake.calls == []


@pytest.mark.parametrize(("nonce_status", "revoke_status"), [(2555, 0), (0, 2555), (0, 343)])
async def test_a_refused_nonce_or_revoke_is_a_provider_error(
    nonce_status: int, revoke_status: int
) -> None:
    fake = FakeWithings(nonce_status=nonce_status, revoke_status=revoke_status)
    with pytest.raises(ProviderError):
        await _client(fake).revoke("access", "363")
    assert len(fake.calls) == (1 if nonce_status else 2)


async def test_an_answer_over_5_mb_is_refused() -> None:
    def huge(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b" " * (MAX_RESPONSE_BYTES + 1))

    http = httpx.AsyncClient(transport=httpx.MockTransport(huge))
    with pytest.raises(ProviderError, match="too much data"):
        await WithingsClient(http, "client-id", SECRET, "http://x").revoke("access", "363")
