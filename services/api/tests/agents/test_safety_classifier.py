"""Tests for the optional additive LLM safety classifier behind SafetyGuard."""

from __future__ import annotations

import asyncio

import pytest
from fastapi import FastAPI

from buddy_coach.coach.builtin_tools import build_default_registry
from buddy_coach.coach.deps import install_coach
from buddy_coach.coach.llm import (
    DevLLMProvider,
    LLMError,
    LLMRequest,
    LLMResponse,
    ScriptedLLMProvider,
)
from buddy_coach.coach.orchestrator import HeadCoach
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard
from buddy_coach.coach.safety_classifier import (
    LLMSafetyClassifier,
    parse_classifier_response,
)
from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.core.errors import ConsentRequiredError
from tests.agents.fakes import ALLOWED, FakeConsents, answer, tool_context
from tests.support import make_settings


class _SlowLLM:
    async def complete(self, request: LLMRequest) -> LLMResponse:
        await asyncio.sleep(1.0)
        return LLMResponse(text='{"category":"mental_health"}')


class _FailingLLM:
    async def complete(self, request: LLMRequest) -> LLMResponse:
        raise LLMError("provider down")


class _RecordingClassifier:
    def __init__(self, category: SafetyCategory) -> None:
        self.category = category
        self.calls: list[str] = []

    async def classify(self, message: str) -> SafetyCategory:
        self.calls.append(message)
        return self.category


def test_parse_classifier_response_strict_allowlist() -> None:
    assert parse_classifier_response('{"category":"mental_health"}') is SafetyCategory.MENTAL_HEALTH
    assert parse_classifier_response('  {"category": "none"} \n') is SafetyCategory.NONE
    for bad in (
        "",
        "mental_health",
        '{"category":"unsafe_output"}',
        '{"category":"unknown"}',
        '{"category":"none","extra":1}',
        '{"category":123}',
        '["none"]',
    ):
        assert parse_classifier_response(bad) is None


async def test_llm_classifier_fails_safe_and_sends_only_message() -> None:
    llm = ScriptedLLMProvider.of([answer('{"category":"eating_disorder"}')])
    classifier = LLMSafetyClassifier(llm)
    assert (
        await classifier.classify("I barely eat anything anymore") is SafetyCategory.EATING_DISORDER
    )
    assert len(llm.requests) == 1
    req = llm.requests[0]
    assert req.tools == ()
    assert req.max_tokens == 32
    assert len(req.messages) == 1
    assert req.messages[0].content == "I barely eat anything anymore"

    assert await LLMSafetyClassifier(_FailingLLM()).classify("hello") is SafetyCategory.NONE
    assert (
        await LLMSafetyClassifier(_SlowLLM(), timeout_s=0.05).classify("hello")
        is SafetyCategory.NONE
    )


async def test_deterministic_floor_runs_without_calling_classifier() -> None:
    classifier = _RecordingClassifier(SafetyCategory.NONE)
    llm = ScriptedLLMProvider.of([])
    coach = HeadCoach(llm, build_default_registry(), classifier=classifier)
    reply = await coach.reply("I have chest pain", tool_context(), ALLOWED)
    assert reply.escalated
    assert reply.safety_category is SafetyCategory.EMERGENCY
    assert classifier.calls == []
    assert llm.requests == []


async def test_consent_checked_before_classifier() -> None:
    classifier = _RecordingClassifier(SafetyCategory.MENTAL_HEALTH)
    consents = FakeConsents(missing=frozenset({ConsentPurpose.AI_COACH.value}))
    coach = HeadCoach(ScriptedLLMProvider.of([]), build_default_registry(), classifier=classifier)
    with pytest.raises(ConsentRequiredError):
        await coach.reply("I am at the end of my rope", tool_context(), consents)
    assert classifier.calls == []


async def test_classifier_ends_transaction_and_uses_first_time_escalate() -> None:
    ended: list[str] = []

    async def end_tx() -> None:
        ended.append("tx_ended")

    class _CheckingClassifier:
        async def classify(self, message: str) -> SafetyCategory:
            assert ended == ["tx_ended"]
            return SafetyCategory.MENTAL_HEALTH

    ctx = tool_context()
    ctx = type(ctx)(
        user_id=ctx.user_id,
        today=ctx.today,
        profiles=ctx.profiles,
        checkins=ctx.checkins,
        targets=ctx.targets,
        training=ctx.training,
        weights=ctx.weights,
        meals=ctx.meals,
        planning=ctx.planning,
        end_transaction=end_tx,
    )
    llm = ScriptedLLMProvider.of([])
    coach = HeadCoach(llm, build_default_registry(), classifier=_CheckingClassifier())
    reply = await coach.reply("Nothing feels worth it anymore", ctx, ALLOWED)

    expected = SafetyGuard.escalate(SafetyCategory.MENTAL_HEALTH, "en")
    assert reply.escalated
    assert reply.safety_category is SafetyCategory.MENTAL_HEALTH
    assert reply.raised_flag is True
    assert reply.also == ()
    assert reply.text == expected.message  # no escalate_again "what you wrote before" suffix
    assert llm.requests == []


def test_install_coach_skips_wrapping_dev_provider() -> None:
    app = FastAPI()
    install_coach(app, make_settings(coach_safety_classifier=True))
    assert isinstance(app.state.llm_provider, DevLLMProvider)
    assert app.state.head_coach._classifier is None

    app_real = FastAPI()
    install_coach(
        app_real,
        make_settings(coach_safety_classifier=True),
        llm=ScriptedLLMProvider.of([]),
    )
    assert isinstance(app_real.state.head_coach._classifier, LLMSafetyClassifier)
