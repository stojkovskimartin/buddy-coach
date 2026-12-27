"""Test doubles for the agent tests that do not need a database."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import Any, cast

from buddy_coach.coach.llm import LLMResponse, ToolCall
from buddy_coach.coach.tools import (
    CheckinReader,
    LoadReader,
    MealReader,
    PlannedWeekReader,
    TargetsReader,
    ToolContext,
    WeightReader,
)
from buddy_coach.profile.service import ProfileService


@dataclass
class FakeProfiles:
    """Stands in for ProfileService: no profile, no goals unless given."""

    profile: Any = None
    goals: list[Any] = field(default_factory=list)

    async def find_profile(self, user_id: uuid.UUID) -> Any:
        return self.profile

    async def list_goals(self, user_id: uuid.UUID, status: Any) -> list[Any]:
        return self.goals


@dataclass
class FakeConsents:
    """Stands in for the consent module: every purpose allowed unless ``allowed`` is False or
    the purpose is in ``missing``."""

    allowed: bool = True
    missing: frozenset[str] = frozenset()
    asked: list[str] = field(default_factory=list)

    async def has_consent(self, user_id: uuid.UUID, purpose: Any) -> bool:
        self.asked.append(str(purpose))
        return self.allowed and str(purpose) not in self.missing


ALLOWED = FakeConsents()


def tool_context(profiles: FakeProfiles | None = None) -> ToolContext:
    """A ToolContext backed by fakes."""
    return ToolContext(
        user_id=uuid.uuid4(),
        today=date(2026, 11, 18),
        profiles=cast(ProfileService, profiles or FakeProfiles()),
        # The stored-data readers are not used by the tests that need no database.
        checkins=cast(CheckinReader, None),
        targets=cast(TargetsReader, None),
        training=cast(LoadReader, None),
        weights=cast(WeightReader, None),
        meals=cast(MealReader, None),
        planning=cast(PlannedWeekReader, None),
    )


def call(name: str, call_id: str = "c1", **arguments: Any) -> LLMResponse:
    """A model response that calls one tool."""
    return LLMResponse(tool_calls=(ToolCall(id=call_id, name=name, arguments=arguments),))


def answer(text: str, tokens: int = 0) -> LLMResponse:
    """A final text answer."""
    return LLMResponse(text=text, output_tokens=tokens)
