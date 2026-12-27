"""Password hashing (Argon2id), JSON Web Tokens and field encryption under the media key."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from collections.abc import Mapping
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


@dataclass(frozen=True, slots=True)
class Keyring:
    """256-bit keys by id (1..255): the current one encrypts, every one decrypts. The id is
    stored next to what it encrypted, so a key can be rotated (ADR-0020)."""

    current_id: int
    keys: Mapping[int, bytes]

    def __post_init__(self) -> None:
        if self.current_id not in self.keys:
            msg = "the current key id must be one of the keys"
            raise ValueError(msg)
        for key_id, key in self.keys.items():
            if not 1 <= key_id <= 255 or len(key) != 32:  # one byte; AES-256
                msg = "key ids are 1..255 and keys 32 bytes"
                raise ValueError(msg)

    @classmethod
    def single(cls, key: bytes, key_id: int = 1) -> Keyring:
        """A keyring with one key."""
        return cls(key_id, {key_id: key})

    @property
    def current(self) -> bytes:
        """The key every new write uses."""
        return self.keys[self.current_id]

    def decrypt(self, named_id: int, nonce: bytes, body: bytes, data: bytes) -> tuple[int, bytes]:
        """AES-256-GCM: the plaintext and the id of the key that opened it. The key named next to
        the value is tried first, then the others: a key that was changed without a new id has
        labelled what it wrote with the wrong one. The tag proves the result. Raises InvalidTag
        when no configured key opens it."""
        for key_id in sorted(self.keys, key=lambda k: k != named_id):
            try:
                return key_id, AESGCM(self.keys[key_id]).decrypt(nonce, body, data)
            except InvalidTag:
                continue
        raise InvalidTag

    def derive(self, label: str) -> Keyring:
        """The same ids with a key for one purpose each, derived with HKDF-SHA256."""
        return Keyring(
            self.current_id,
            {
                key_id: HKDF(
                    algorithm=hashes.SHA256(), length=32, salt=None, info=label.encode()
                ).derive(key)
                for key_id, key in self.keys.items()
            },
        )


def media_keyring(settings: Settings) -> Keyring:
    """``media_key`` (current) and ``media_key_previous`` (read only, during a rotation)."""
    current_id, keys = settings.media_keys()
    return Keyring(current_id, keys)


def media_derived_keyring(settings: Settings, label: str) -> Keyring:
    """Keys for one purpose, derived with HKDF-SHA256 from the media keys (kept outside the
    server and its backups, ADR-0013), never from ``jwt_secret``: a leaked JWT secret then
    reveals none of the data sealed with them."""
    return media_keyring(settings).derive(label)


_NONCE_BYTES = 12


class UnsealError(Exception):
    """A sealed value does not decrypt: changed, moved to another owner, or another key."""


def seal(keys: Keyring, plaintext: bytes, associated_data: bytes) -> bytes:
    """AES-256-GCM under the current key: its key id byte, a random 96-bit nonce, then
    ciphertext and tag. The associated data (e.g. the owner's id) must be the same to open it."""
    nonce = secrets.token_bytes(_NONCE_BYTES)
    key_id = bytes([keys.current_id])
    return key_id + nonce + AESGCM(keys.current).encrypt(nonce, plaintext, key_id + associated_data)


def unseal(keys: Keyring, sealed: bytes, associated_data: bytes) -> bytes:
    """Open a value made by ``seal``; raises UnsealError when no configured key opens it."""
    return unseal_with_id(keys, sealed, associated_data)[1]


def unseal_with_id(keys: Keyring, sealed: bytes, associated_data: bytes) -> tuple[int, bytes]:
    """``unseal``, with the id of the key that opened the value (it may be mislabelled)."""
    if len(sealed) < 1 + _NONCE_BYTES + 16:
        raise UnsealError
    key_id, nonce, body = sealed[:1], sealed[1 : 1 + _NONCE_BYTES], sealed[1 + _NONCE_BYTES :]
    try:
        return keys.decrypt(key_id[0], nonce, body, key_id + associated_data)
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
    session_id: uuid.UUID | None = None


def create_token(
    subject: uuid.UUID,
    token_type: TokenType,
    settings: Settings,
    *,
    now: datetime | None = None,
    session_id: uuid.UUID | None = None,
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
        session_id=session_id,
    )
    payload: dict[str, str | int] = {
        "sub": str(subject),
        "typ": token_type.value,
        "jti": claims.jti,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": int(issued.timestamp()),
        "exp": int(claims.expires_at.timestamp()),
    }
    if session_id is not None:
        payload["sid"] = str(session_id)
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
        raw_sid = payload.get("sid")
        session_id = uuid.UUID(str(raw_sid)) if raw_sid is not None else None
    except ValueError as exc:
        raise AuthenticationError("Token is invalid.") from exc
    return TokenClaims(
        subject=subject,
        token_type=expected_type,
        jti=str(payload["jti"]),
        expires_at=datetime.fromtimestamp(int(payload["exp"]), UTC),
        session_id=session_id,
    )
