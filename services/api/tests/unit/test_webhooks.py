"""Unit tests for webhook signature verification and provider user-id extraction."""

from __future__ import annotations

import base64
import hashlib
import hmac
from datetime import UTC, datetime

from buddy_coach.integrations.domain import Provider
from buddy_coach.integrations.webhooks import (
    extract_provider_user_id,
    verify_polar_signature,
    verify_whoop_signature,
    verify_withings_token,
    webhook_secret,
)
from tests.support import make_settings

NOW = datetime(2026, 12, 31, 12, 0, 0, tzinfo=UTC)
TS_MS = str(int(NOW.timestamp() * 1000))


def _whoop_sig(body: bytes, ts: str, secret: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), ts.encode("ascii") + body, hashlib.sha256).digest()
    return base64.b64encode(digest).decode("ascii")


def _polar_sig(body: bytes, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


def test_webhook_secret_resolution() -> None:
    empty = make_settings(
        whoop_client_secret=None, polar_webhook_secret=None, withings_webhook_secret=None
    )
    assert webhook_secret(empty, Provider.WHOOP) is None
    assert webhook_secret(empty, Provider.POLAR) is None
    assert webhook_secret(empty, Provider.WITHINGS) is None
    configured = make_settings(
        whoop_client_secret="w-sec", polar_webhook_secret="p-sec", withings_webhook_secret="t-sec"
    )
    assert webhook_secret(configured, Provider.WHOOP) == "w-sec"
    assert webhook_secret(configured, Provider.POLAR) == "p-sec"
    assert webhook_secret(configured, Provider.WITHINGS) == "t-sec"


def test_whoop_signature_valid_and_replay_window() -> None:
    body = b'{"user_id": 42, "type": "workout.updated"}'
    sig = _whoop_sig(body, TS_MS, "whoop-secret")
    assert verify_whoop_signature(body, sig, TS_MS, "whoop-secret", NOW) is True
    assert verify_whoop_signature(body, "wrong", TS_MS, "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, sig, TS_MS, "other", NOW) is False
    assert verify_whoop_signature(body + b" ", sig, TS_MS, "whoop-secret", NOW) is False
    # Stale timestamp (> 5 minutes old or in future) rejected even with valid signature.
    old_ts = str(int((NOW.timestamp() - 301) * 1000))
    assert (
        verify_whoop_signature(
            body, _whoop_sig(body, old_ts, "whoop-secret"), old_ts, "whoop-secret", NOW
        )
        is False
    )
    future_ts = str(int((NOW.timestamp() + 301) * 1000))
    assert (
        verify_whoop_signature(
            body, _whoop_sig(body, future_ts, "whoop-secret"), future_ts, "whoop-secret", NOW
        )
        is False
    )
    assert verify_whoop_signature(body, sig, "not-a-number", "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, sig, "²", "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, sig, "١٢٣", "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, sig, "", "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, sig, "9" * 5000, "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, sig, "1" + "0" * 400, "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, "café", TS_MS, "whoop-secret", NOW) is False
    assert verify_whoop_signature(body, None, TS_MS, "whoop-secret", NOW) is False
    assert webhook_secret(make_settings(polar_webhook_secret="   "), Provider.POLAR) is None


def test_polar_signature_and_withings_token() -> None:
    body = b'{"event":"EXERCISE","user_id":123}'
    sig = _polar_sig(body, "polar-secret")
    assert verify_polar_signature(body, sig, "polar-secret") is True
    assert verify_polar_signature(body, sig.upper(), "polar-secret") is True
    assert verify_polar_signature(body, "deadbeef", "polar-secret") is False
    assert verify_polar_signature(body, "café", "polar-secret") is False
    assert verify_polar_signature(body, None, "polar-secret") is False

    assert verify_withings_token("my-token", "my-token") is True
    assert verify_withings_token("wrong", "my-token") is False
    assert verify_withings_token(None, "my-token") is False


def test_extract_provider_user_id() -> None:
    assert extract_provider_user_id(Provider.WHOOP, b'{"user_id": 99}', "application/json") == "99"
    assert (
        extract_provider_user_id(Provider.POLAR, b'{"event": "PING", "timestamp": "x"}', None)
        is None
    )
    assert (
        extract_provider_user_id(Provider.POLAR, b'{"event": "EXERCISE", "user_id": 555}', None)
        == "555"
    )
    assert (
        extract_provider_user_id(
            Provider.WITHINGS,
            b"userid=777&appli=1",
            "application/x-www-form-urlencoded",
        )
        == "777"
    )
    assert (
        extract_provider_user_id(Provider.WITHINGS, b'{"userid": "888"}', "application/json")
        == "888"
    )
    assert extract_provider_user_id(Provider.WHOOP, b'{"user_id": true}', None) is None
    assert extract_provider_user_id(Provider.WHOOP, b"not-json", None) is None
    assert extract_provider_user_id(Provider.POLAR, b"", None) is None
