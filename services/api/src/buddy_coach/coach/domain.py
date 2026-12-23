"""The stored conversation: what one exchange is, what is kept and what the model sees again.
Pure (ADR-0021)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.safety import SafetyCategory

MAX_TURNS = 500
"""Exchanges kept per user, whatever their age; the oldest go first."""
MAX_REPLY_CHARS = 8000
"""Longer model answers are cut (a model may ignore the token limit)."""

CONTEXT_TURNS = 6
CONTEXT_CHARS = 4000
CONTEXT_AGE = timedelta(days=7)
"""What the model gets of the earlier conversation: the newest answered exchanges, whole ones
only. Small on purpose: every step of an agent sends it again, out of the same token budget."""

FLAG_AGE = timedelta(hours=24)
"""How long a red flag still counts for the messages after it."""


@dataclass(frozen=True, slots=True)
class Reply:
    """The coach's stored answer."""

    text: str
    agent: AgentName
    replied_at: datetime
    safety_category: SafetyCategory = SafetyCategory.NONE
    language: str = "en"
    raised_flag: bool = False
    """The message raised a red flag that counts for the messages after it (``follow_up``)."""
    also: tuple[SafetyCategory, ...] = ()
    """Less serious red flags the message raised besides ``safety_category``."""
    released_at: datetime | None = None
    """When the user last released one of its flags."""
    released: tuple[SafetyCategory, ...] | None = None
    """The flags released. None: stored by an earlier version, where ``released_at`` meant all."""

    @property
    def raised(self) -> tuple[SafetyCategory, ...]:
        """Every red flag the message raised, the most serious first."""
        return tuple(dict.fromkeys((self.safety_category, *self.also))) if self.raised_flag else ()

    @property
    def open_flags(self) -> tuple[SafetyCategory, ...]:
        """The red flags raised and not released."""
        if self.released is None:
            return () if self.released_at else self.raised
        return tuple(flag for flag in self.raised if flag not in self.released)

    @property
    def is_advice(self) -> bool:
        """False for the Safety Guard's fixed replies."""
        return self.safety_category is SafetyCategory.NONE


@dataclass(frozen=True, slots=True)
class Turn:
    """One exchange: the user's message and, once there is one, the answer."""

    id: uuid.UUID
    message: str
    language: str
    asked_at: datetime
    reply: Reply | None = None


_EPOCH = datetime.fromtimestamp(0, UTC)


@dataclass(frozen=True, slots=True)
class Conversation:
    """What was said before a new message: the exchanges, oldest first, and the time now."""

    turns: tuple[Turn, ...] = ()
    now: datetime = _EPOCH


NO_CONVERSATION = Conversation()


def context_turns(earlier: Conversation) -> list[Turn]:
    """The exchanges to send with a new message, oldest first.

    Left out: messages without an answer, and every exchange the Safety Guard answered: its
    replies are not advice to build on, and red-flag messages never reach the model.
    """
    chosen: list[Turn] = []
    room = CONTEXT_CHARS
    for turn in reversed(earlier.turns):
        if turn.asked_at < earlier.now - CONTEXT_AGE or len(chosen) == CONTEXT_TURNS:
            break
        if turn.reply is None or not turn.reply.is_advice:
            continue
        room -= len(turn.message) + len(turn.reply.text)
        if room < 0:
            break
        chosen.append(turn)
    return chosen[::-1]
