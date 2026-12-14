from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest

from buddy_coach.core.errors import AuthenticationError
from buddy_coach.core.security import (
    SEALED_VERSION,
    TokenType,
    UnsealError,
    create_token,
    decode_token,
    hash_password,
    media_derived_key,
    password_needs_rehash,
    seal,
    sha256_hex,
    unseal,
    verify_password,
)
from tests.support import PRODUCTION_MEDIA_KEY, make_settings


def test_hash_and_verify_password() -> None:
    hashed = hash_password("a-long-password")
    assert hashed != "a-long-password"
    assert verify_password("a-long-password", hashed)
    assert not verify_password("wrong-password", hashed)
    assert not password_needs_rehash(hashed)


def test_verify_password_with_garbage_hash_returns_false() -> None:
    assert not verify_password("anything", "not-a-hash")


def test_sha256_hex_is_stable() -> None:
    assert sha256_hex("abc") == sha256_hex("abc")
    assert len(sha256_hex("abc")) == 64


def test_token_round_trip() -> None:
    settings = make_settings()
    user_id = uuid.uuid4()
    token, claims = create_token(user_id, TokenType.ACCESS, settings)
    decoded = decode_token(token, TokenType.ACCESS, settings)
    assert decoded.subject == user_id
    assert decoded.jti == claims.jti
    assert decoded.token_type is TokenType.ACCESS


def test_refresh_token_lives_longer_than_access_token() -> None:
    settings = make_settings()
    _, access = create_token(uuid.uuid4(), TokenType.ACCESS, settings)
    _, refresh = create_token(uuid.uuid4(), TokenType.REFRESH, settings)
    assert refresh.expires_at - access.expires_at > timedelta(days=1)


def test_wrong_token_type_is_rejected() -> None:
    settings = make_settings()
    token, _ = create_token(uuid.uuid4(), TokenType.REFRESH, settings)
    with pytest.raises(AuthenticationError, match="Wrong token type"):
        decode_token(token, TokenType.ACCESS, settings)


def test_expired_token_is_rejected() -> None:
    settings = make_settings()
    past = datetime.now(UTC) - timedelta(hours=2)
    token, _ = create_token(uuid.uuid4(), TokenType.ACCESS, settings, now=past)
    with pytest.raises(AuthenticationError, match="expired"):
        decode_token(token, TokenType.ACCESS, settings)


def test_token_signed_with_other_secret_is_rejected() -> None:
    token, _ = create_token(uuid.uuid4(), TokenType.ACCESS, make_settings())
    other = make_settings(jwt_secret="another-secret-" + "y" * 40)
    with pytest.raises(AuthenticationError, match="invalid"):
        decode_token(token, TokenType.ACCESS, other)


def test_token_with_none_algorithm_is_rejected() -> None:
    settings = make_settings()
    forged = jwt.encode(
        {
            "sub": str(uuid.uuid4()),
            "typ": "access",
            "jti": "x",
            "iss": "buddy-coach",
            "aud": "buddy-coach-api",
            "iat": 0,
            "exp": 9_999_999_999,
        },
        key=None,
        algorithm="none",
    )
    with pytest.raises(AuthenticationError):
        decode_token(forged, TokenType.ACCESS, settings)


def test_token_with_non_uuid_subject_is_rejected() -> None:
    settings = make_settings()
    now = int(datetime.now(UTC).timestamp())
    token = jwt.encode(
        {
            "sub": "not-a-uuid",
            "typ": "access",
            "jti": "x",
            "iss": "buddy-coach",
            "aud": "buddy-coach-api",
            "iat": now,
            "exp": now + 60,
        },
        settings.jwt_secret.get_secret_value(),
        algorithm="HS256",
    )
    with pytest.raises(AuthenticationError):
        decode_token(token, TokenType.ACCESS, settings)


def test_token_for_other_audience_is_rejected() -> None:
    token, _ = create_token(uuid.uuid4(), TokenType.ACCESS, make_settings())
    other = make_settings(jwt_audience="another-service")
    with pytest.raises(AuthenticationError, match="invalid"):
        decode_token(token, TokenType.ACCESS, other)


def test_media_derived_keys_differ_by_label_and_never_equal_the_media_key() -> None:
    settings = make_settings()
    totp_key = media_derived_key(settings, "buddy-coach/totp/v1")
    codes_key = media_derived_key(settings, "buddy-coach/recovery-codes/v1")
    assert len(totp_key) == len(codes_key) == 32
    assert totp_key != codes_key != settings.media_key_bytes()
    assert totp_key == media_derived_key(settings, "buddy-coach/totp/v1")
    assert totp_key != media_derived_key(
        make_settings(media_key=PRODUCTION_MEDIA_KEY), "buddy-coach/totp/v1"
    )


def test_seal_round_trip_and_every_tamper_is_refused() -> None:
    key = media_derived_key(make_settings(), "buddy-coach/totp/v1")
    owner, other = uuid.uuid4().bytes, uuid.uuid4().bytes
    sealed = seal(key, b"JBSWY3DPEHPK3PXP", owner)
    assert sealed[0] == SEALED_VERSION
    assert b"JBSWY3DPEHPK3PXP" not in sealed
    assert unseal(key, sealed, owner) == b"JBSWY3DPEHPK3PXP"
    assert seal(key, b"JBSWY3DPEHPK3PXP", owner) != sealed  # a new nonce each time
    with pytest.raises(UnsealError):
        unseal(key, sealed, other)  # moved to another user
    with pytest.raises(UnsealError):
        unseal(key, sealed[:-1] + bytes([sealed[-1] ^ 1]), owner)
    with pytest.raises(UnsealError):
        unseal(key, bytes([2]) + sealed[1:], owner)  # unknown version
    with pytest.raises(UnsealError):
        unseal(key, sealed[:10], owner)
    with pytest.raises(UnsealError):
        unseal(media_derived_key(make_settings(), "buddy-coach/recovery-codes/v1"), sealed, owner)


def test_mfa_tokens_live_five_minutes_and_are_no_access_tokens() -> None:
    settings = make_settings()
    now = datetime.now(UTC)
    token, claims = create_token(uuid.uuid4(), TokenType.MFA, settings, now=now)
    assert claims.expires_at - now == timedelta(minutes=5)
    assert decode_token(token, TokenType.MFA, settings).subject == claims.subject
    with pytest.raises(AuthenticationError):
        decode_token(token, TokenType.ACCESS, settings)
    access, _ = create_token(uuid.uuid4(), TokenType.ACCESS, settings)
    with pytest.raises(AuthenticationError):
        decode_token(access, TokenType.MFA, settings)
