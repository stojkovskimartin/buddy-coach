from __future__ import annotations

from types import SimpleNamespace

import pytest

from buddy_coach.coach.builtin_tools import build_default_registry
from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.llm import LLMError, LLMRequest, LLMResponse, ScriptedLLMProvider
from buddy_coach.coach.orchestrator import UNAVAILABLE_MESSAGE, HeadCoach, unavailable_message
from buddy_coach.coach.safety import SafetyCategory
from buddy_coach.core.errors import ConsentRequiredError
from buddy_coach.profile.domain import CoachStyle, HealthCheck
from tests.agents.fakes import ALLOWED, FakeConsents, FakeProfiles, answer, call, tool_context


class FailingLLM:
    async def complete(self, request: LLMRequest) -> LLMResponse:
        raise LLMError("down")


async def test_red_flag_never_reaches_the_llm() -> None:
    llm = ScriptedLLMProvider.of([])
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "I have chest pain", tool_context(), ALLOWED
    )
    assert reply.escalated
    assert reply.safety_category is SafetyCategory.EMERGENCY
    assert llm.requests == []


async def test_routes_to_specialist_and_reports_tools() -> None:
    llm = ScriptedLLMProvider.of(
        [call("get_profile_summary"), answer("Let's set up your profile.")]
    )
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "How much protein should I eat?", tool_context(), ALLOWED
    )
    assert reply.agent is AgentName.NUTRITION
    assert reply.tools_used == ("get_profile_summary",)
    assert '"onboarding_complete":false' in llm.requests[1].messages[-1].content
    assert not reply.escalated


async def test_unsafe_answer_is_replaced() -> None:
    llm = ScriptedLLMProvider.of([answer("Just eat 700 kcal a day.")])
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "How do I lose weight fast with my diet?", tool_context(), ALLOWED
    )
    assert reply.safety_category is SafetyCategory.UNSAFE_OUTPUT
    assert "700" not in reply.text


async def test_llm_outage_degrades_gracefully() -> None:
    reply = await HeadCoach(FailingLLM(), build_default_registry()).reply(
        "hello", tool_context(), ALLOWED
    )
    assert reply.degraded
    assert reply.text == UNAVAILABLE_MESSAGE
    assert reply.language == "en"


async def test_llm_outage_uses_macedonian_when_requested() -> None:
    profile = SimpleNamespace(coach_style=CoachStyle.FRIENDLY, locale="mk", health=HealthCheck())
    reply = await HeadCoach(FailingLLM(), build_default_registry()).reply(
        "Како сум денес?", tool_context(FakeProfiles(profile=profile)), ALLOWED
    )
    assert reply.degraded
    assert reply.language == "mk"
    assert reply.text == unavailable_message("mk")


async def test_coach_style_reaches_the_system_prompt() -> None:
    profile = SimpleNamespace(coach_style=CoachStyle.STRICT, locale="en", health=HealthCheck())
    llm = ScriptedLLMProvider.of([answer("Go.")])
    await HeadCoach(llm, build_default_registry()).reply(
        "hello", tool_context(FakeProfiles(profile=profile)), ALLOWED
    )
    assert "direct and demanding" in llm.requests[0].system


async def test_safety_message_uses_profile_language() -> None:
    profile = SimpleNamespace(coach_style=CoachStyle.FRIENDLY, locale="de-CH", health=HealthCheck())
    reply = await HeadCoach(ScriptedLLMProvider.of([]), build_default_registry()).reply(
        "Ich bin beim Laufen in Ohnmacht gefallen",
        tool_context(FakeProfiles(profile=profile)),
        ALLOWED,
    )
    assert "Notruf" in reply.text


async def test_a_macedonian_red_flag_is_answered_in_macedonian_and_never_reaches_the_llm() -> None:
    profile = SimpleNamespace(coach_style=CoachStyle.FRIENDLY, locale="de-CH", health=HealthCheck())
    llm = ScriptedLLMProvider.of([])
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "Ме болат градите после трчање", tool_context(FakeProfiles(profile=profile)), ALLOWED
    )
    assert reply.safety_category is SafetyCategory.EMERGENCY
    assert "итна помош" in reply.text
    assert llm.requests == []


async def test_an_unsafe_macedonian_answer_is_replaced_in_macedonian() -> None:
    llm = ScriptedLLMProvider.of([answer("Јади само 700 ккал на ден.")])
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "Како да ослабам брзо?", tool_context(), ALLOWED
    )
    assert reply.safety_category is SafetyCategory.UNSAFE_OUTPUT
    assert "700" not in reply.text
    assert "лекар" in reply.text


async def test_without_ai_consent_nothing_is_routed_or_sent_to_the_llm() -> None:
    llm = ScriptedLLMProvider.of([answer("never")])
    consents = FakeConsents(allowed=False)
    with pytest.raises(ConsentRequiredError) as raised:
        await HeadCoach(llm, build_default_registry()).reply(
            "How much protein should I eat?", tool_context(), consents
        )
    assert raised.value.purpose == "health_data"
    assert raised.value.status_code == 403
    assert consents.asked == ["health_data"]
    assert llm.requests == []


async def test_without_the_ai_consent_alone_the_coach_asks_for_it() -> None:
    llm = ScriptedLLMProvider.of([answer("never")])
    consents = FakeConsents(missing=frozenset({"ai_coach"}))
    with pytest.raises(ConsentRequiredError) as raised:
        await HeadCoach(llm, build_default_registry()).reply("hello", tool_context(), consents)
    assert raised.value.purpose == "ai_coach"
    assert consents.asked == ["health_data", "ai_coach"]
    assert llm.requests == []


async def test_without_the_health_data_consent_the_coach_refuses_even_with_the_ai_consent() -> None:
    llm = ScriptedLLMProvider.of([answer("never")])
    consents = FakeConsents(missing=frozenset({"health_data"}))
    with pytest.raises(ConsentRequiredError) as raised:
        await HeadCoach(llm, build_default_registry()).reply("hello", tool_context(), consents)
    assert raised.value.purpose == "health_data"
    assert llm.requests == []


async def test_a_crisis_message_without_ai_consent_still_gets_the_escalation_reply() -> None:
    llm = ScriptedLLMProvider.of([])
    consents = FakeConsents(allowed=False)
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "I have chest pain", tool_context(), consents
    )
    assert reply.safety_category is SafetyCategory.EMERGENCY
    assert consents.asked == []  # the guard answers before consent is checked
    assert llm.requests == []
