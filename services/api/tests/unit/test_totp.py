"""RFC 6238 one-time passwords and recovery codes (identity/totp.py)."""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import pytest

from buddy_coach.identity import totp as totp_module
from buddy_coach.identity.totp import (
    RECOVERY_CODE_COUNT,
    hotp,
    looks_like_totp,
    matching_step,
    new_recovery_codes,
    new_secret,
    normalise_recovery_code,
    otpauth_uri,
    secret_bytes,
    time_step,
    totp,
)

SHA1_KEY = b"12345678901234567890"
SHA256_KEY = b"12345678901234567890123456789012"
SHA512_KEY = b"1234567890" * 6 + b"1234"

# RFC 6238, Appendix B: (Unix time, SHA-1, SHA-256, SHA-512), 8 digits.
RFC6238_VECTORS = [
    (59, "94287082", "46119246", "90693936"),
    (1111111109, "07081804", "68084774", "25091201"),
    (1111111111, "14050471", "67062674", "99943326"),
    (1234567890, "89005924", "91819424", "93441116"),
    (2000000000, "69279037", "90698825", "38618901"),
    (20000000000, "65353130", "77737706", "47863826"),
]


@pytest.mark.parametrize(("unix", "sha1", "sha256", "sha512"), RFC6238_VECTORS)
def test_rfc_6238_appendix_b_vectors(unix: int, sha1: str, sha256: str, sha512: str) -> None:
    at = datetime.fromtimestamp(unix, UTC)
    assert totp(SHA1_KEY, at, digits=8, digest="sha1") == sha1
    assert totp(SHA256_KEY, at, digits=8, digest="sha256") == sha256
    assert totp(SHA512_KEY, at, digits=8, digest="sha512") == sha512


def test_rfc_4226_hotp_vectors() -> None:
    expected = ["755224", "287082", "359152", "969429", "338314"]
    assert [hotp(SHA1_KEY, counter) for counter in range(5)] == expected


def test_the_window_accepts_one_step_either_side_only() -> None:
    at = datetime(2026, 12, 3, 12, 0, 15, tzinfo=UTC)
    step = time_step(at)
    for offset in (-1, 0, 1):
        code = hotp(SHA1_KEY, step + offset)
        assert matching_step(SHA1_KEY, code, at) == step + offset
    for offset in (-2, 2):
        assert matching_step(SHA1_KEY, hotp(SHA1_KEY, step + offset), at) is None
    assert matching_step(SHA1_KEY, totp(SHA1_KEY, at + timedelta(seconds=90)), at) is None


@pytest.mark.parametrize("code", ["", "12345", "1234567", "12345a", "١٢٣٤٥٦", "abcde-fghij"])
def test_anything_but_six_ascii_digits_is_refused(code: str) -> None:
    assert matching_step(SHA1_KEY, code, datetime.now(UTC)) is None


def test_surrounding_spaces_are_ignored() -> None:
    at = datetime.now(UTC)
    assert matching_step(SHA1_KEY, f" {totp(SHA1_KEY, at)} ", at) == time_step(at)


def test_a_new_secret_is_160_random_bits_in_base32() -> None:
    first, second = new_secret(), new_secret()
    assert first != second
    assert len(first) == 32
    assert "=" not in first
    assert len(secret_bytes(first)) == 20
    assert base64.b32encode(secret_bytes(first)).decode() == first


def test_the_otpauth_link_carries_issuer_and_parameters() -> None:
    uri = otpauth_uri("JBSWY3DPEHPK3PXP", "anna@example.com")
    parts = urlsplit(uri)
    assert parts.scheme == "otpauth"
    assert parts.netloc == "totp"
    assert parts.path == "/Buddy%20Coach:anna@example.com"
    query = parse_qs(parts.query)
    assert query == {
        "secret": ["JBSWY3DPEHPK3PXP"],
        "issuer": ["Buddy Coach"],
        "algorithm": ["SHA1"],
        "digits": ["6"],
        "period": ["30"],
    }


def test_recovery_codes_are_ten_unique_base32_pairs() -> None:
    codes = new_recovery_codes()
    assert len(codes) == RECOVERY_CODE_COUNT == len(set(codes))
    for code in codes:
        assert len(code) == 11
        assert code[5] == "-"
        assert normalise_recovery_code(code) == code.replace("-", "")


def test_recovery_codes_are_normalised_and_shapes_refused() -> None:
    assert normalise_recovery_code(" ABCDE-fgh27 ") == "abcdefgh27"
    assert normalise_recovery_code("abcde fgh27") == "abcdefgh27"
    for wrong in ("abcde-fgh2", "abcde-fgh218", "abcde-fgh1!", "", "123456"):
        assert normalise_recovery_code(wrong) is None
    assert looks_like_totp("123456")
    assert not looks_like_totp("abcde-fghij")


def test_a_step_already_used_is_skipped_for_a_later_one_with_the_same_code() -> None:
    at = datetime(2026, 12, 3, 12, 0, 15, tzinfo=UTC)
    step = time_step(at)
    code = hotp(SHA1_KEY, step)
    assert matching_step(SHA1_KEY, code, at, after=step - 1) == step
    assert matching_step(SHA1_KEY, code, at, after=step) is None
    # Every candidate is checked: the newest unused step wins, not the first match.
    later = hotp(SHA1_KEY, step + 1)
    assert matching_step(SHA1_KEY, later, at, after=step) == step + 1


def test_newest_matching_step_wins_when_two_steps_share_a_code(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    at = datetime(2026, 12, 3, 12, 0, 15, tzinfo=UTC)
    step = time_step(at)
    # A rare collision, forced: the steps before and after the current one show the same code.
    monkeypatch.setattr(
        totp_module, "hotp", lambda _key, counter, *_: "111111" if counter != step else "222222"
    )
    assert matching_step(SHA1_KEY, "111111", at) == step + 1
    assert matching_step(SHA1_KEY, "111111", at, after=step - 1) == step + 1
    assert matching_step(SHA1_KEY, "111111", at, after=step + 1) is None
