"""Time-based one-time passwords (RFC 6238, on HOTP from RFC 4226) for authenticator apps, and
recovery codes. Pure functions: storage, replay protection and keys are the service's job."""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import struct
from datetime import datetime
from urllib.parse import quote, urlencode

STEP_SECONDS = 30
DIGITS = 6
WINDOW = 1
"""Steps accepted before and after the current one, for clocks that drift a little."""
SECRET_BYTES = 20  # 160 bits, as RFC 4226 recommends for SHA-1
ISSUER = "Buddy Coach"

RECOVERY_CODE_COUNT = 10
_RECOVERY_GROUP = 5
_BASE32 = "abcdefghijklmnopqrstuvwxyz234567"
_RECOVERY_SHAPE = re.compile(rf"^[{_BASE32}]{{{_RECOVERY_GROUP * 2}}}$")
_TOTP_SHAPE = re.compile(rf"^[0-9]{{{DIGITS}}}$")


def new_secret() -> str:
    """A new shared secret: 20 random bytes in base32 without padding (what the apps expect)."""
    return base64.b32encode(secrets.token_bytes(SECRET_BYTES)).decode().rstrip("=")


def secret_bytes(secret: str) -> bytes:
    """The raw key of a base32 secret (padding added back)."""
    return base64.b32decode(secret + "=" * (-len(secret) % 8))


def hotp(key: bytes, counter: int, digits: int = DIGITS, digest: str = "sha1") -> str:
    """HOTP (RFC 4226): HMAC of the counter, dynamically truncated to ``digits`` digits."""
    mac = hmac.new(key, struct.pack(">Q", counter), getattr(hashlib, digest)).digest()
    offset = mac[-1] & 0x0F
    value = struct.unpack(">I", mac[offset : offset + 4])[0] & 0x7FFFFFFF
    return f"{value % 10**digits:0{digits}d}"


def time_step(at: datetime) -> int:
    """The 30-second step ``at`` falls in, counted from the Unix epoch."""
    return int(at.timestamp()) // STEP_SECONDS


def totp(key: bytes, at: datetime, digits: int = DIGITS, digest: str = "sha1") -> str:
    """The code an authenticator app shows at ``at``."""
    return hotp(key, time_step(at), digits, digest)


def matching_step(key: bytes, code: str, at: datetime, after: int | None = None) -> int | None:
    """The newest step (current one, one before or one after) whose code is ``code`` and that is
    later than ``after`` (the last step already used), or None. Every candidate is compared in
    constant time, so a code shared by two steps is never refused for the older, used one."""
    code = code.strip()
    if not _TOTP_SHAPE.match(code):
        return None
    now = time_step(at)
    found = None
    for step in range(now - WINDOW, now + WINDOW + 1):
        matches = hmac.compare_digest(hotp(key, step), code)
        if matches and (after is None or step > after):
            found = step
    return found


def otpauth_uri(secret: str, account: str) -> str:
    """The ``otpauth://`` link (Key URI format) an authenticator app reads from a QR code."""
    label = f"{quote(ISSUER, safe='')}:{quote(account, safe='@')}"
    query = urlencode(
        {
            "secret": secret,
            "issuer": ISSUER,
            "algorithm": "SHA1",
            "digits": DIGITS,
            "period": STEP_SECONDS,
        },
        quote_via=quote,
    )
    return f"otpauth://totp/{label}?{query}"


def new_recovery_codes() -> list[str]:
    """Ten one-time codes like ``k3d9x-q2mzp`` (50 random bits each)."""
    codes = []
    for _ in range(RECOVERY_CODE_COUNT):
        chars = "".join(secrets.choice(_BASE32) for _ in range(_RECOVERY_GROUP * 2))
        codes.append(f"{chars[:_RECOVERY_GROUP]}-{chars[_RECOVERY_GROUP:]}")
    return codes


def normalise_recovery_code(code: str) -> str | None:
    """A recovery code as stored (lower case, no spaces or dash), or None when it cannot be one."""
    cleaned = re.sub(r"[\s-]", "", code).lower()
    return cleaned if _RECOVERY_SHAPE.match(cleaned) else None


def recovery_shaped(raw: bytes) -> str:
    """50 bits of ``raw`` (at least 7 bytes) written like a recovery code."""
    chars = base64.b32encode(raw).decode().lower()[: _RECOVERY_GROUP * 2]
    return f"{chars[:_RECOVERY_GROUP]}-{chars[_RECOVERY_GROUP:]}"


def looks_like_totp(code: str) -> bool:
    """Six digits: a code from the app, not a recovery code."""
    return bool(_TOTP_SHAPE.match(code.strip()))
