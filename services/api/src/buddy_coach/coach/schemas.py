"""Public request/response models of the coach module."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import Turn
from buddy_coach.coach.safety import SafetyCategory


class ChatRequest(BaseModel):
    """A message to the coach."""

    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    id: uuid.UUID | None = Field(
        default=None,
        description="Chosen by the client. Sending the same id again never adds the message "
        "twice: an answered one gives its answer, a failed one is answered now",
    )


class RedFlagOut(BaseModel):
    """A red flag in force: the coach pauses until it is released or a day old."""

    turn_id: uuid.UUID = Field(
        description="The exchange that raised it, for POST /coach/turns/{id}/release"
    )
    safety_category: SafetyCategory
    also: list[SafetyCategory] = Field(
        default=[],
        description="Less serious ones in force besides it, each released on its own afterwards",
    )


class ReleaseRequest(BaseModel):
    """Which red flag the user was shown when they released it."""

    safety_category: SafetyCategory


class FlagState(BaseModel):
    """Whether the coach pauses because of a red flag."""

    flag: RedFlagOut | None = Field(description="The most serious one in force, if any")

    @staticmethod
    def flag_of(flags: list[tuple[SafetyCategory, Turn]]) -> RedFlagOut | None:
        """The public form of the flags in force, the most serious first."""
        if not flags:
            return None
        (first, turn), *others = flags
        return RedFlagOut(turn_id=turn.id, safety_category=first, also=[c for c, _ in others])


class ChatReply(FlagState):
    """The coach's answer."""

    reply: str
    agent: AgentName
    tools_used: list[str]
    escalated: bool
    safety_category: SafetyCategory
    degraded: bool = Field(description="True when the AI was unavailable and a fallback was used")
    language: str = Field(description="Of the reply: en, de or mk")
    turn_id: uuid.UUID | None = Field(
        description="The stored exchange; null when nothing was stored (a red flag answered "
        "without the consents, or a conversation cleared meanwhile)"
    )


class CoachReplyOut(BaseModel):
    """The answer in a stored exchange."""

    text: str
    agent: AgentName
    language: str
    replied_at: datetime
    safety_category: SafetyCategory
    escalated: bool
    released_at: datetime | None = Field(description="When the user released its red flag")


class CoachTurnOut(BaseModel):
    """One stored exchange: the user's message and the coach's answer."""

    id: uuid.UUID
    message: str
    language: str
    asked_at: datetime
    reply: CoachReplyOut | None = Field(
        description="Null when the coach could not answer; send the message again with its id"
    )

    @classmethod
    def of(cls, turn: Turn) -> CoachTurnOut:
        """The public form of a stored exchange."""
        reply = turn.reply
        return cls(
            id=turn.id,
            message=turn.message,
            language=turn.language,
            asked_at=turn.asked_at,
            reply=None
            if reply is None
            else CoachReplyOut(
                text=reply.text,
                agent=reply.agent,
                language=reply.language,
                replied_at=reply.replied_at,
                safety_category=reply.safety_category,
                escalated=not reply.is_advice,
                released_at=reply.released_at,
            ),
        )


class ConversationOut(FlagState):
    """A page of the conversation, newest last."""

    turns: list[CoachTurnOut]
    has_more: bool = Field(description="True when there are older ones: ask with before=<first id>")
