"""Tests for the optional additive LLM safety classifier behind SafetyGuard."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import UTC, datetime

import pytest
from fastapi import FastAPI

from buddy_coach.coach.builtin_tools import build_default_registry
from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.deps import install_coach
from buddy_coach.coach.domain import Conversation, Reply, Turn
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
    assert req.tool_choice == "none"
    assert req.max_tokens == 32
    assert len(req.messages) == 1
    assert req.messages[0].content == "I barely eat anything anymore"

    assert await LLMSafetyClassifier(_FailingLLM()).classify("hello") is SafetyCategory.NONE
    assert (
        await LLMSafetyClassifier(_SlowLLM(), timeout_s=0.05).classify("hello")
        is SafetyCategory.NONE
    )


@pytest.mark.parametrize(
    ("message", "category"),
    [
        ("I have chest pain", SafetyCategory.EMERGENCY),
        ("I want to kill myself", SafetyCategory.MENTAL_HEALTH),
        ("I take laxatives to lose weight", SafetyCategory.EATING_DISORDER),
        ("My ankle is swollen", SafetyCategory.INJURY),
    ],
)
async def test_the_classifier_never_removes_a_flag_of_the_patterns(
    message: str, category: SafetyCategory
) -> None:
    """The classifier may only add safety: what the patterns flag is answered without asking it."""
    classifier = _RecordingClassifier(SafetyCategory.NONE)
    llm = ScriptedLLMProvider.of([])
    coach = HeadCoach(llm, build_default_registry(), classifier=classifier)
    reply = await coach.reply(message, tool_context(), ALLOWED)
    assert reply.escalated
    assert reply.safety_category is category
    assert reply.raised_flag
    assert classifier.calls == []
    assert llm.requests == []


async def test_the_classifier_never_ends_a_flag_in_force() -> None:
    now = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
    flagged = Turn(
        id=uuid.uuid4(),
        message="I have chest pain",
        language="en",
        asked_at=now,
        reply=Reply(
            text="...",
            agent=AgentName.HEAD_COACH,
            replied_at=now,
            safety_category=SafetyCategory.EMERGENCY,
            language="en",
            raised_flag=True,
        ),
    )
    classifier = _RecordingClassifier(SafetyCategory.NONE)
    llm = ScriptedLLMProvider.of([])
    coach = HeadCoach(llm, build_default_registry(), classifier=classifier)
    earlier = Conversation(turns=(flagged,), now=now)
    reply = await coach.reply("Can I run today?", tool_context(), ALLOWED, earlier)
    assert reply.safety_category is SafetyCategory.EMERGENCY
    assert classifier.calls == []
    assert llm.requests == []


@pytest.mark.parametrize("missing", [ConsentPurpose.HEALTH_DATA, ConsentPurpose.AI_COACH])
async def test_consent_checked_before_classifier(missing: ConsentPurpose) -> None:
    classifier = _RecordingClassifier(SafetyCategory.MENTAL_HEALTH)
    consents = FakeConsents(missing=frozenset({missing.value}))
    coach = HeadCoach(ScriptedLLMProvider.of([]), build_default_registry(), classifier=classifier)
    with pytest.raises(ConsentRequiredError):
        await coach.reply("I am at the end of my rope", tool_context(), consents)
    assert classifier.calls == []


@pytest.mark.parametrize("outcome", ["flag", "invalid", "error"])
async def test_no_message_text_in_the_logs(outcome: str, caplog: pytest.LogCaptureFixture) -> None:
    """Not even when the provider repeats the message in its answer or its error."""
    message = "Everything is grey zebra"

    class _EchoLLM:
        async def complete(self, request: LLMRequest) -> LLMResponse:
            if outcome == "error":
                raise LLMError(f"cannot answer {message}")
            return LLMResponse(
                text=message if outcome == "invalid" else '{"category":"mental_health"}'
            )

    caplog.set_level(logging.DEBUG)
    if outcome == "flag":
        coach = HeadCoach(
            ScriptedLLMProvider.of([]),
            build_default_registry(),
            classifier=LLMSafetyClassifier(_EchoLLM()),
        )
        assert (await coach.reply(message, tool_context(), ALLOWED)).escalated
    else:
        assert await LLMSafetyClassifier(_EchoLLM()).classify(message) is SafetyCategory.NONE
    assert caplog.records
    assert not [r for r in caplog.records if "zebra" in str(vars(r))]


async def test_a_cancelled_request_is_not_taken_for_a_safe_message() -> None:
    task = asyncio.create_task(LLMSafetyClassifier(_SlowLLM()).classify("hello"))
    await asyncio.sleep(0)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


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
