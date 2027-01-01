"""Wiring of the coach network into the app."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, FastAPI, Request
from sqlalchemy.ext.asyncio import AsyncSession

from buddy_coach.body.deps import BodyServiceDep
from buddy_coach.checkin.deps import CheckinServiceDep
from buddy_coach.coach.builtin_tools import build_default_registry
from buddy_coach.coach.llm import (
    AnthropicProvider,
    DevLLMProvider,
    LLMProvider,
    OpenAICompatibleProvider,
)
from buddy_coach.coach.orchestrator import ConsentCheck, HeadCoach
from buddy_coach.coach.safety_classifier import LLMSafetyClassifier
from buddy_coach.coach.service import CoachChat, ConversationService
from buddy_coach.coach.tools import ToolContext
from buddy_coach.consent.deps import ConsentServiceDep
from buddy_coach.core.clock import local_date
from buddy_coach.core.config import LLMProviderName, Settings
from buddy_coach.core.db import get_session
from buddy_coach.core.deps import Clock, get_app_settings, get_clock
from buddy_coach.identity.deps import AttemptLimiterDep, ClientIpDep, CurrentUserDep
from buddy_coach.identity.domain import AttemptAction
from buddy_coach.meals.deps import MealServiceDep
from buddy_coach.nutrition.deps import NutritionServiceDep
from buddy_coach.planning.deps import PlanningServiceDep
from buddy_coach.profile.deps import ProfileServiceDep
from buddy_coach.workouts.deps import WorkoutServiceDep


def build_llm_provider(settings: Settings) -> LLMProvider:
    """The configured LLM provider."""
    if settings.llm_provider is LLMProviderName.ANTHROPIC:
        assert settings.anthropic_api_key is not None  # noqa: S101  # enforced by Settings
        return AnthropicProvider(settings.anthropic_api_key.get_secret_value(), settings.llm_model)
    if settings.llm_provider is LLMProviderName.OPENAI_COMPATIBLE:
        assert settings.llm_base_url is not None  # noqa: S101  # enforced by Settings
        key = settings.llm_api_key.get_secret_value() if settings.llm_api_key else None
        return OpenAICompatibleProvider(settings.llm_base_url, settings.llm_model, key)
    return DevLLMProvider()


def install_coach(app: FastAPI, settings: Settings, llm: LLMProvider | None = None) -> None:
    """Create the shared, stateless coach objects once per app."""
    provider = llm or build_llm_provider(settings)
    app.state.llm_provider = provider
    classifier = (
        LLMSafetyClassifier(provider)
        if settings.coach_safety_classifier and not isinstance(provider, DevLLMProvider)
        else None
    )
    app.state.head_coach = HeadCoach(provider, build_default_registry(), classifier=classifier)


async def close_coach(app: FastAPI) -> None:
    """Release resources held by the LLM provider (e.g. its HTTP client)."""
    llm = getattr(app.state, "llm_provider", None)
    close = getattr(llm, "aclose", None)
    if close is not None:
        await close()


def get_head_coach(request: Request) -> HeadCoach:
    """The app's Head Coach."""
    coach: HeadCoach = request.app.state.head_coach
    return coach


async def get_tool_context(
    current: CurrentUserDep,
    profiles: ProfileServiceDep,
    checkins: CheckinServiceDep,
    nutrition: NutritionServiceDep,
    workouts: WorkoutServiceDep,
    body: BodyServiceDep,
    meals: MealServiceDep,
    planning: PlanningServiceDep,
    clock: Annotated[Clock, Depends(get_clock)],
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> ToolContext:
    """Per-request tool context for the authenticated user, on their local calendar day."""
    conversation = ConversationService(session, settings, now=clock)
    return ToolContext(
        user_id=current.id,
        today=local_date(clock(), await profiles.timezone_for(current.id)),
        profiles=profiles,
        checkins=checkins,
        targets=nutrition,
        training=workouts,
        weights=body,
        meals=meals,
        planning=planning,
        end_transaction=session.commit,  # the tools only read
        food_numbers_paused=lambda: conversation.food_numbers_paused(current.id),
    )


def get_consent_check(consents: ConsentServiceDep) -> ConsentCheck:
    """The consent module's check, behind the coach's own protocol."""
    return consents


def get_conversation_service(
    session: Annotated[AsyncSession, Depends(get_session)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    clock: Annotated[Clock, Depends(get_clock)],
) -> ConversationService:
    """The stored conversation, sharing the request's session."""
    return ConversationService(session, settings, now=clock)


ConversationServiceDep = Annotated[ConversationService, Depends(get_conversation_service)]


def get_coach_chat(
    current: CurrentUserDep,
    coach: Annotated[HeadCoach, Depends(get_head_coach)],
    conversation: ConversationServiceDep,
    consents: Annotated[ConsentCheck, Depends(get_consent_check)],
    limiter: AttemptLimiterDep,
    ip: ClientIpDep,
) -> CoachChat:
    """Sending messages, with the message limits per user and address."""

    async def count_message(action: AttemptAction) -> None:
        await limiter.check(action, ip, str(current.id))

    return CoachChat(coach, conversation, consents, count_message)


CoachChatDep = Annotated[CoachChat, Depends(get_coach_chat)]
ToolContextDep = Annotated[ToolContext, Depends(get_tool_context)]
