"""Typed tools and the registry that enforces which agent may call which tool."""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Awaitable, Callable, Collection
from dataclasses import dataclass
from datetime import date
from typing import Any, Protocol

from pydantic import BaseModel, ValidationError

from buddy_coach.body.domain import WeightSource
from buddy_coach.body.schemas import WeightHistoryOut
from buddy_coach.checkin.schemas import CheckinOut
from buddy_coach.coach.contracts import AgentContract
from buddy_coach.coach.llm import ToolCall, ToolSpec
from buddy_coach.core.errors import DomainError
from buddy_coach.meals.schemas import DailyTotalsOut, MealDayOut
from buddy_coach.nutrition.schemas import TargetsOut
from buddy_coach.planning.schemas import PlannedWeekOut
from buddy_coach.profile.service import ProfileService
from buddy_coach.workouts.schemas import LoadOut

logger = logging.getLogger(__name__)

TOOL_UNAVAILABLE = "Tool is temporarily unavailable."


class CheckinReader(Protocol):
    """Reads saved check-ins (implemented by the check-in module)."""

    async def get(self, user_id: uuid.UUID, day: date) -> CheckinOut: ...


class TargetsReader(Protocol):
    """Reads today's nutrition targets (implemented by the nutrition module)."""

    async def targets_today(
        self, user_id: uuid.UUID, without: Collection[WeightSource] = ()
    ) -> TargetsOut: ...


class LoadReader(Protocol):
    """Reads the training load (implemented by the workouts module)."""

    async def load(self, user_id: uuid.UUID, days: int) -> LoadOut: ...


class WeightReader(Protocol):
    """Reads body weights and their trend (implemented by the body module)."""

    async def history(
        self,
        user_id: uuid.UUID,
        start: date,
        end: date,
        without: Collection[WeightSource] = (),
    ) -> WeightHistoryOut: ...

    async def has_weights(
        self, user_id: uuid.UUID, start: date, end: date, sources: Collection[WeightSource]
    ) -> bool: ...


class MealReader(Protocol):
    """Reads the food diary (implemented by the meals module)."""

    async def day(self, user_id: uuid.UUID, day: date) -> MealDayOut: ...

    async def daily_totals(
        self, user_id: uuid.UUID, start: date, end: date
    ) -> list[DailyTotalsOut]: ...


class PlannedWeekReader(Protocol):
    """Reads this week's adapted training plan (implemented by the planning module)."""

    async def current_week(self, user_id: uuid.UUID) -> PlannedWeekOut: ...


async def _nothing() -> None:
    """There is no transaction to end."""


async def _not_paused() -> bool:
    """Food numbers are shown."""
    return False


@dataclass(frozen=True, slots=True)
class ToolContext:
    """What a tool may use. Tools never see the user's email or name.

    ``today`` is the user's local calendar day, so tools agree with the rest of the app.
    """

    user_id: uuid.UUID
    today: date
    profiles: ProfileService
    checkins: CheckinReader
    targets: TargetsReader
    training: LoadReader
    weights: WeightReader
    meals: MealReader
    planning: PlannedWeekReader
    end_transaction: Callable[[], Awaitable[None]] = _nothing
    """Called before every model call, so no database transaction waits for the model."""
    food_numbers_paused: Callable[[], Awaitable[bool]] = _not_paused
    """Whether calorie, macro and body-weight numbers are hidden in the app now (ADR-0021)."""


ToolHandler = Callable[[ToolContext, Any], Awaitable[BaseModel]]


@dataclass(frozen=True, slots=True)
class Tool:
    """A capability an agent can invoke, with validated input and output."""

    name: str
    description: str
    input_model: type[BaseModel]
    handler: ToolHandler
    food_numbers: bool = False
    """It answers food or body-weight numbers: unavailable while the app hides them."""

    def spec(self) -> ToolSpec:
        """The tool as the LLM sees it."""
        schema = self.input_model.model_json_schema()
        schema.pop("title", None)
        return ToolSpec(name=self.name, description=self.description, input_schema=schema)


@dataclass(frozen=True, slots=True)
class ToolOutcome:
    """Result of one tool call, serialised for the model."""

    name: str
    ok: bool
    content: str


class ToolRegistry:
    """All tools, plus the permission check against an agent's contract."""

    def __init__(self) -> None:
        self._tools: dict[str, Tool] = {}

    def register(self, tool: Tool) -> None:
        """Add a tool. Names must be unique."""
        if tool.name in self._tools:
            msg = f"tool {tool.name} is already registered"
            raise ValueError(msg)
        self._tools[tool.name] = tool

    def names(self) -> frozenset[str]:
        """Registered tool names."""
        return frozenset(self._tools)

    def specs_for(self, contract: AgentContract) -> tuple[ToolSpec, ...]:
        """Specs of the tools this agent may use, in a stable order."""
        return tuple(
            self._tools[n].spec() for n in sorted(contract.allowed_tools) if n in self._tools
        )

    async def execute(
        self, call: ToolCall, contract: AgentContract, ctx: ToolContext
    ) -> ToolOutcome:
        """Run a tool call. Never raises for model mistakes: errors go back to the model."""
        if call.name not in contract.allowed_tools:
            logger.warning("tool_not_allowed", extra={"agent": contract.name, "tool": call.name})
            return ToolOutcome(
                call.name, ok=False, content=_error("This tool is not available to you.")
            )
        tool = self._tools.get(call.name)
        if tool is None:
            return ToolOutcome(call.name, ok=False, content=_error("Unknown tool."))
        try:
            arguments = tool.input_model.model_validate(call.arguments)
        except ValidationError as exc:
            return ToolOutcome(
                call.name, ok=False, content=_error(f"Invalid arguments: {exc.errors()}")
            )
        try:
            if tool.food_numbers and await ctx.food_numbers_paused():
                # Not why: the model's provider must not learn it.
                return ToolOutcome(call.name, ok=False, content=_error(TOOL_UNAVAILABLE))
            result = await tool.handler(ctx, arguments)
        except (DomainError, ValueError) as exc:
            return ToolOutcome(call.name, ok=False, content=_error(str(exc)))
        except Exception:
            # Infrastructure failures must not crash the chat; the model gets a generic error.
            logger.exception("tool_failed", extra={"tool": call.name})
            return ToolOutcome(call.name, ok=False, content=_error(TOOL_UNAVAILABLE))
        return ToolOutcome(call.name, ok=True, content=result.model_dump_json())


def _error(message: str) -> str:
    return json.dumps({"error": message}, default=str)
