"""Consent versions and who receives the coach's task context."""

from __future__ import annotations

import pytest

from buddy_coach.consent.domain import (
    ANTHROPIC_RECIPIENT,
    CURRENT_VERSIONS,
    NO_RECIPIENT_DEV,
    NO_RECIPIENT_LOCAL,
    UNKNOWN_RECIPIENT,
    ConsentPurpose,
    ai_recipient,
    is_current,
)


def test_every_purpose_has_a_current_version() -> None:
    assert set(CURRENT_VERSIONS) == set(ConsentPurpose)


def test_consent_counts_only_when_granted_for_the_current_version() -> None:
    purpose = ConsentPurpose.AI_COACH
    current = CURRENT_VERSIONS[purpose]
    assert is_current(True, current, purpose)
    assert not is_current(False, current, purpose)
    assert not is_current(True, current - 1, purpose)  # an older text was agreed to


def test_the_dev_coach_sends_nothing() -> None:
    assert ai_recipient("dev", None) == NO_RECIPIENT_DEV


def test_anthropic_is_named_with_its_country() -> None:
    assert ai_recipient("anthropic", None) == ANTHROPIC_RECIPIENT == "Anthropic (USA)"


@pytest.mark.parametrize(
    "base_url",
    [
        "http://localhost:11434/v1",
        "http://127.0.0.1:1234/v1",
        "http://[::1]:11434/v1",
        "http://host.docker.internal:11434/v1",
        "http://LOCALHOST:11434/v1",
    ],
)
def test_a_model_on_this_server_receives_nothing_from_outside(base_url: str) -> None:
    assert ai_recipient("openai_compatible", base_url) == NO_RECIPIENT_LOCAL


@pytest.mark.parametrize(
    ("base_url", "host"),
    [
        ("https://api.groq.com/openai/v1", "api.groq.com"),
        ("https://user:secret@openrouter.ai/api/v1", "openrouter.ai"),
        (
            "https://generativelanguage.googleapis.com/v1beta/openai/",
            "generativelanguage.googleapis.com",
        ),
    ],
)
def test_a_hosted_model_is_named_by_its_host(base_url: str, host: str) -> None:
    assert ai_recipient("openai_compatible", base_url) == host


@pytest.mark.parametrize(
    ("base_url", "expected"),
    [
        ("https://user:pass@api.x.com/v1", "api.x.com"),
        ("https://api.x.com/v1?token=abc", "api.x.com"),
        ("user:pass@api.x.com/v1", UNKNOWN_RECIPIENT),  # no scheme: no parsable host
        ("api.x.com/v1?token=abc", UNKNOWN_RECIPIENT),
        ("http://[::1/v1", UNKNOWN_RECIPIENT),  # unparsable
        (None, UNKNOWN_RECIPIENT),
    ],
)
def test_the_recipient_never_contains_the_raw_url(base_url: str | None, expected: str) -> None:
    recipient = ai_recipient("openai_compatible", base_url)
    assert recipient == expected
    for secret in ("pass", "token", "abc", "/v1", "@"):
        assert secret not in recipient
