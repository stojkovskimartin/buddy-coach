"""Password hashing (Argon2id), JSON Web Tokens and field encryption under the media key."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from buddy_coach.core.config import Settings
from buddy_coach.core.errors import AuthenticationError

_hasher = PasswordHasher()

# A valid hash for a random password, verified when a user does not exist so that
# login takes the same time either way (prevents user enumeration by timing).
DUMMY_PASSWORD_HASH = _hasher.hash(secrets.token_urlsafe(32))


def hash_password(password: str) -> str:
    """Hash a password with Argon2id."""
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Return True if the password matches the hash. Never raises for a wrong password."""
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    """True when the hash was made with outdated parameters."""
    return _hasher.check_needs_rehash(password_hash)


def sha256_hex(value: str) -> str:
    """Hex SHA-256, used to store token identifiers without storing the tokens."""
    return hashlib.sha256(value.encode()).hexdigest()


def derived_key(settings: Settings, label: str) -> bytes:
    """A key for one purpose, derived from ``jwt_secret`` (HMAC-SHA256 with the label), so one
    server secret serves several purposes without a value being usable for another."""
    secret = settings.jwt_secret.get_secret_value().encode()
    return hmac.new(secret, label.encode(), "sha256").digest()


def keyed_hash(key: bytes, value: str) -> str:
    """Hex HMAC-SHA256 of a value: stored instead of the value (codes, addresses, IPs), useless
    without the server's key."""
    return hmac.new(key, value.encode(), "sha256").hexdigest()


def media_derived_key(settings: Settings, label: str) -> bytes:
    """A 256-bit key for one purpose, derived with HKDF-SHA256 from ``media_key`` (the key kept
    outside the server and its backups, ADR-0013), never from ``jwt_secret``: a leaked JWT
    secret then reveals none of the data sealed with it."""
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=label.encode()).derive(
        settings.media_key_bytes()
    )


SEALED_VERSION = 1
_NONCE_BYTES = 12


class UnsealError(Exception):
    """A sealed value does not decrypt: changed, moved to another owner, or another key."""


def seal(key: bytes, plaintext: bytes, associated_data: bytes) -> bytes:
    """AES-256-GCM: a version byte, a random 96-bit nonce, then ciphertext and tag. The
    associated data (e.g. the owner's id) must be the same to open it."""
    nonce = secrets.token_bytes(_NONCE_BYTES)
    version = bytes([SEALED_VERSION])
    return version + nonce + AESGCM(key).encrypt(nonce, plaintext, version + associated_data)


def unseal(key: bytes, sealed: bytes, associated_data: bytes) -> bytes:
    """Open a value made by ``seal``; raises UnsealError on any mismatch."""
    if len(sealed) < 1 + _NONCE_BYTES + 16 or sealed[0] != SEALED_VERSION:
        raise UnsealError
    version, nonce, body = sealed[:1], sealed[1 : 1 + _NONCE_BYTES], sealed[1 + _NONCE_BYTES :]
    try:
        return AESGCM(key).decrypt(nonce, body, version + associated_data)
    except InvalidTag as exc:
        raise UnsealError from exc


class TokenType(StrEnum):
    """Kinds of JWT issued by the API."""

    ACCESS = "access"
    REFRESH = "refresh"
    MFA = "mfa"
    """Proves a correct password (or reset code) for 5 minutes, until the second factor."""


MFA_TOKEN_TTL = timedelta(minutes=5)


@dataclass(frozen=True, slots=True)
class TokenClaims:
    """Validated claims of a decoded token."""

    subject: uuid.UUID
    token_type: TokenType
    jti: str
    expires_at: datetime


def create_token(
    subject: uuid.UUID, token_type: TokenType, settings: Settings, *, now: datetime | None = None
) -> tuple[str, TokenClaims]:
    """Create a signed token and return it with its claims."""
    issued = now or datetime.now(UTC)
    ttl = {
        TokenType.ACCESS: timedelta(minutes=settings.access_token_ttl_minutes),
        TokenType.REFRESH: timedelta(days=settings.refresh_token_ttl_days),
        TokenType.MFA: MFA_TOKEN_TTL,
    }[token_type]
    claims = TokenClaims(
        subject=subject,
        token_type=token_type,
        jti=secrets.token_urlsafe(16),
        expires_at=issued + ttl,
    )
    payload = {
        "sub": str(subject),
        "typ": token_type.value,
        "jti": claims.jti,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": int(issued.timestamp()),
        "exp": int(claims.expires_at.timestamp()),
    }
    token = jwt.encode(
        payload, settings.jwt_secret.get_secret_value(), algorithm=settings.jwt_algorithm
    )
    return token, claims


def decode_token(token: str, expected_type: TokenType, settings: Settings) -> TokenClaims:
    """Verify signature, expiry and type. Raises AuthenticationError on any problem."""
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret.get_secret_value(),
            algorithms=[settings.jwt_algorithm],
            issuer=settings.jwt_issuer,
            audience=settings.jwt_audience,
            options={"require": ["sub", "typ", "jti", "exp", "iat", "iss", "aud"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthenticationError("Token has expired.") from exc
    except jwt.PyJWTError as exc:
        raise AuthenticationError("Token is invalid.") from exc

    if payload.get("typ") != expected_type.value:
        raise AuthenticationError("Wrong token type.")
    try:
        subject = uuid.UUID(str(payload["sub"]))
    except ValueError as exc:
        raise AuthenticationError("Token is invalid.") from exc
    return TokenClaims(
        subject=subject,
        token_type=expected_type,
        jti=str(payload["jti"]),
        expires_at=datetime.fromtimestamp(int(payload["exp"]), UTC),
    )
