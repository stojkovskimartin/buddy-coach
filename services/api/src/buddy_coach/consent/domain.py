"""Consent purposes, their current versions and who receives data for the AI coach. Pure."""

from __future__ import annotations

from enum import StrEnum
from urllib.parse import urlsplit


class ConsentPurpose(StrEnum):
    """What the user consents to. Each purpose is asked for and withdrawn on its own."""

    HEALTH_DATA = "health_data"  # processing health data at all; given at registration
    AI_COACH = "ai_coach"  # sending the coach's task context to the AI provider


CURRENT_VERSIONS: dict[ConsentPurpose, int] = {
    ConsentPurpose.HEALTH_DATA: 1,
    ConsentPurpose.AI_COACH: 1,
}
"""Raise a purpose's version when what it covers changes: everyone is asked again."""

WITHDRAW_BY_DELETION = frozenset({ConsentPurpose.HEALTH_DATA})
"""Purposes the app cannot work without: withdrawing them means deleting the account."""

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
        try:
            host = (urlsplit(base_url or "").hostname or "").lower()
        except ValueError:  # e.g. an invalid IPv6 literal
            host = ""
        if host in LOCAL_HOSTS:
            return NO_RECIPIENT_LOCAL
        return host or UNKNOWN_RECIPIENT
    return NO_RECIPIENT_DEV
