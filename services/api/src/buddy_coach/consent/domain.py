"""Consent purposes, their current versions and who receives data for the AI features. Pure."""

from __future__ import annotations

from enum import StrEnum
from urllib.parse import urlsplit


class ConsentPurpose(StrEnum):
    """What the user consents to. Each purpose is asked for and withdrawn on its own."""

    HEALTH_DATA = "health_data"  # processing health data at all; given at sign-up
    AI_COACH = (
        "ai_coach"  # storing the conversation; sending it and the task context to the AI provider
    )
    FOOD_PHOTOS_AI = "food_photos_ai"  # sending a meal photo to the vision model


CURRENT_VERSIONS: dict[ConsentPurpose, int] = {
    ConsentPurpose.HEALTH_DATA: 2,  # 2: heart values, connected accounts (ADR-0026)
    ConsentPurpose.AI_COACH: 2,  # 2: the conversation is stored and sent as context (ADR-0021)
    ConsentPurpose.FOOD_PHOTOS_AI: 1,
}
"""Raise a purpose's version when what it covers changes: everyone is asked again. The texts in both
apps change with it, and `CONSENT_TEXT_VERSIONS` in packages/api-client, the version of the text a
client shows and sends back as proof of what was agreed to."""

LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "host.docker.internal"})

NO_RECIPIENT_DEV = "none: answers come from the app itself"
NO_RECIPIENT_LOCAL = "none: a model on this server"
ANTHROPIC_RECIPIENT = "Anthropic (USA)"
UNKNOWN_RECIPIENT = "the AI provider this server uses"


def is_current(granted: bool, version: int, purpose: ConsentPurpose) -> bool:
    """True when the latest decision grants the purpose's current version."""
    return granted and version == CURRENT_VERSIONS[purpose]


def ai_recipient(provider: str, base_url: str | None) -> str:
    """Who receives the coach's task context, as shown to the user before they allow it.

    ``provider`` is the configured LLM provider name (dev, anthropic, openai_compatible). Only
    the parsed host name or a fixed label is returned, never the URL itself (it may carry
    credentials, paths or query tokens).
    """
    if provider == "anthropic":
        return ANTHROPIC_RECIPIENT
    if provider == "openai_compatible":
        return _host_label(base_url)
    return NO_RECIPIENT_DEV


def vision_recipient(provider: str, base_url: str | None) -> str | None:
    """Who receives meal photos for food recognition, as shown before the user allows it.

    ``provider`` is the configured vision provider (off, dev, openai_compatible); None when food
    recognition is off. Like ``ai_recipient``, never the URL itself.
    """
    if provider == "openai_compatible":
        return _host_label(base_url)
    if provider == "dev":
        return NO_RECIPIENT_DEV
    return None


def _host_label(base_url: str | None) -> str:
    try:
        host = (urlsplit(base_url or "").hostname or "").lower()
    except ValueError:  # e.g. an invalid IPv6 literal
        host = ""
    if host in LOCAL_HOSTS:
        return NO_RECIPIENT_LOCAL
    return host or UNKNOWN_RECIPIENT
