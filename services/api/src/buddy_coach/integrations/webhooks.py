"""Pure webhook signature verification and provider user-id extraction (no logging, no I/O)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import datetime
from urllib.parse import parse_qs

from buddy_coach.core.config import Settings
from buddy_coach.integrations.domain import Provider

MAX_WEBHOOK_BYTES = 65_536
"""Hard cap for streamed webhook payloads (64 KiB)."""
WHOOP_TIMESTAMP_MAX_AGE_SECONDS = 300
"""Replay window for WHOOP v2 webhook timestamps (5 minutes)."""


def webhook_secret(settings: Settings, provider: Provider) -> str | None:
    """The configured verification secret/token for ``provider``, or None when disabled."""
    raw = {
        Provider.WHOOP: settings.whoop_client_secret,
        Provider.POLAR: settings.polar_webhook_secret,
        Provider.WITHINGS: settings.withings_webhook_secret,
    }[provider]
    if raw is None:
        return None
    value = raw.get_secret_value().strip()
    return value or None


def verify_whoop_signature(
    raw_body: bytes,
    signature: str | None,
    timestamp: str | None,
    secret: str,
    now: datetime,
) -> bool:
    """Verify WHOOP v2 ``X-WHOOP-Signature`` (base64 HMAC-SHA256 over ``timestamp + raw_body``)
    and reject missing, non-ASCII, non-integer, overly long, or stale
    ``X-WHOOP-Signature-Timestamp`` (epoch ms)."""
    if not signature or not timestamp or not secret:
        return False
    ts_text = timestamp.strip()
    if not ts_text.isascii() or not ts_text.isdigit() or len(ts_text) > 16:
        return False
    ts_ms = int(ts_text)
    age_seconds = abs(now.timestamp() - (ts_ms / 1000.0))
    if age_seconds > WHOOP_TIMESTAMP_MAX_AGE_SECONDS:
        return False
    signed = ts_text.encode("ascii") + raw_body
    digest = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).digest()
    expected = base64.b64encode(digest)
    return hmac.compare_digest(expected, signature.strip().encode("utf-8"))


def verify_polar_signature(raw_body: bytes, signature: str | None, secret: str) -> bool:
    """Verify Polar AccessLink ``Polar-Webhook-Signature`` (hex HMAC-SHA256 over raw body)."""
    if not signature or not secret:
        return False
    expected = (
        hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest().encode("ascii")
    )
    return hmac.compare_digest(expected, signature.strip().lower().encode("utf-8"))


def verify_withings_token(token: str | None, secret: str) -> bool:
    """Verify Withings callback authenticity via constant-time comparison of the ``?token=...``
    query parameter (Withings Data API notifications carry no HMAC header)."""
    if not token or not secret:
        return False
    return hmac.compare_digest(secret.encode("utf-8"), token.encode("utf-8"))


def _string_id(value: object) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        stripped = value.strip()
        return stripped if stripped and len(stripped) <= 64 else None
    return None


def extract_provider_user_id(
    provider: Provider, raw_body: bytes, content_type: str | None
) -> str | None:
    """Extract only the provider's user id from a verified webhook payload (never health values).
    Returns None for Polar PING events, missing ids, or malformed payloads."""
    if not raw_body:
        return None
    ctype = (content_type or "").lower()
    if provider is Provider.WITHINGS and "application/x-www-form-urlencoded" in ctype:
        try:
            form = parse_qs(raw_body.decode("utf-8"), keep_blank_values=False)
        except UnicodeDecodeError:
            return None
        values = form.get("userid")
        return _string_id(values[0]) if values else None
    try:
        data = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict):
        return None
    if provider is Provider.POLAR and data.get("event") == "PING":
        return None
    if provider is Provider.WITHINGS:
        return _string_id(data.get("userid"))
    return _string_id(data.get("user_id"))
