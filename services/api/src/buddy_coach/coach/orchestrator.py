"""Head Coach: the single entry point that guards, routes, delegates and checks answers."""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass, replace
from typing import Protocol

from buddy_coach.coach.agent import Agent
from buddy_coach.coach.contracts import CONTRACTS, AgentName, system_prompt
from buddy_coach.coach.domain import (
    MAX_REPLY_CHARS,
    NO_CONVERSATION,
    Conversation,
    Turn,
    context_turns,
)
from buddy_coach.coach.follow_up import (
    blocking_flag,
    breaks_food_pause,
    in_force,
    stays_in_force,
)
from buddy_coach.coach.llm import LLMError, LLMProvider, Message
from buddy_coach.coach.routing import IntentRouter
from buddy_coach.coach.safety import (
    SafetyCategory,
    SafetyGuard,
    SafetyVerdict,
    safety_language,
    text_language,
)
from buddy_coach.coach.safety_classifier import SafetyClassifier
from buddy_coach.coach.tools import ToolContext, ToolRegistry
from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.core.errors import ConsentRequiredError

logger = logging.getLogger(__name__)

UNAVAILABLE_MESSAGE = (
    "I cannot reach my coaching brain right now. Your data is safe; please try again in a minute."
)
_UNAVAILABLE_MESSAGES: dict[str, str] = {
    "en": UNAVAILABLE_MESSAGE,
    "de": (
        "Ich erreiche mein Coaching-Modell gerade nicht. Deine Daten sind sicher; "
        "versuch es in einer Minute noch einmal."
    ),
    "mk": (
        "Во моментов не можам да стигнам до моделот на тренерот. Твоите податоци се безбедни; "
        "обиди се повторно за една минута."
    ),
    "fr": (
        "Je ne peux pas joindre le modèle du coach pour le moment. Tes données sont en sécurité ; "
        "réessaie dans une minute."
    ),
    "it": (
        "Al momento non riesco a raggiungere il modello del coach. I tuoi dati sono al sicuro; "
        "riprova tra un minuto."
    ),
}


def unavailable_message(language: str = "en") -> str:
    """The outage message when the LLM cannot be reached, in the user's language."""
    return _UNAVAILABLE_MESSAGES.get(language, UNAVAILABLE_MESSAGE)


COACH_PURPOSES = (ConsentPurpose.HEALTH_DATA, ConsentPurpose.AI_COACH)
"""What the coach needs: health data processed at all, and sent to the AI provider."""


class ConsentCheck(Protocol):
    """Whether the user allowed a purpose (implemented by the consent module)."""

    async def has_consent(self, user_id: uuid.UUID, purpose: ConsentPurpose) -> bool: ...


@dataclass(frozen=True, slots=True)
class CoachReply:
    """The answer the user sees, with metadata for the client and the audit log."""

    text: str
    agent: AgentName
    tools_used: tuple[str, ...] = ()
    limits_hit: tuple[str, ...] = ()
    safety_category: SafetyCategory = SafetyCategory.NONE
    degraded: bool = False
    raised_flag: bool = False
    """The message raised a red flag that counts for the messages after it."""
    also: tuple[SafetyCategory, ...] = ()
    """Less serious red flags it raised besides ``safety_category``."""
    language: str = "en"

    @property
    def escalated(self) -> bool:
        """True when the Safety Guard replaced normal coaching."""
        return self.safety_category is not SafetyCategory.NONE


class HeadCoach:
    """Guard input → check consent → route → run the specialist → guard output."""

    def __init__(
        self,
        llm: LLMProvider,
        registry: ToolRegistry,
        guard: SafetyGuard | None = None,
        router: IntentRouter | None = None,
        classifier: SafetyClassifier | None = None,
    ) -> None:
        self._llm = llm
        self._registry = registry
        self._guard = guard or SafetyGuard()
        self._router = router or IntentRouter()
        self._classifier = classifier

    async def language_of(self, message: str, ctx: ToolContext) -> str:
        """The language of the Safety Guard's replies to a message (en, de, mk, fr or it)."""
        profile = await ctx.profiles.find_profile(ctx.user_id)
        return safety_language(profile.locale if profile else None, message)

    def screen(
        self, message: str, language: str, earlier: Conversation = NO_CONVERSATION
    ) -> CoachReply | None:
        """The Safety Guard's fixed reply to a red flag, in the message or together with the
        conversation before it; None when coaching may go on."""
        verdict = self._guard.check_input(message, language)
        if verdict.allowed:
            return self.pause(message, language, earlier)
        raised = stays_in_force(message, verdict.category)
        return self._with_crisis(self._fixed(verdict, raised=raised), earlier)

    def pause(self, message: str, language: str, earlier: Conversation) -> CoachReply | None:
        """The fixed reply to a message that raises no red flag itself while one of the
        conversation before it is in force; None when none holds it back."""
        flag = blocking_flag(message, self._router.topics(message), earlier, self._guard)
        if flag is SafetyCategory.NONE:
            return None
        reply = self._fixed(self._guard.escalate_again(flag, language), raised=False)
        return self._with_crisis(reply, earlier)

    def recheck(
        self, message: str, reply: CoachReply, language: str, since: Conversation
    ) -> CoachReply:
        """An answer right before it goes out, with the red flags of the conversation as it is
        ``since``: another device may have raised one while the model was working, or after the
        answer was stored."""
        if reply.raised_flag:
            return self._with_crisis(reply, since)
        held = self.pause(message, language, since)
        if held is not None:
            return held
        if breaks_food_pause(reply.text, since, self._guard):
            verdict = self._guard.escalate_again(SafetyCategory.EATING_DISORDER, language)
            return replace(
                reply,
                text=verdict.message or "",
                safety_category=verdict.category,
                language=verdict.language,
                degraded=False,
            )
        return reply

    def _with_crisis(self, reply: CoachReply, earlier: Conversation) -> CoachReply:
        """A fixed reply with what a crisis needs: its reply always comes first, with the numbers
        to call, and an emergency still in force is not forgotten for it."""
        text = reply.text
        crisis = reply.safety_category is SafetyCategory.MENTAL_HEALTH
        if not crisis and in_force(SafetyCategory.MENTAL_HEALTH, earlier, self._guard):
            crisis = True
            first = self._guard.escalate(SafetyCategory.MENTAL_HEALTH, reply.language).message or ""
            if first not in text:  # a stored reply may hold it already
                again = self._guard.escalate_again(SafetyCategory.MENTAL_HEALTH, reply.language)
                text = f"{again.message}\n\n{text}"
        raised = (reply.safety_category, *reply.also)
        if (
            crisis
            and SafetyCategory.EMERGENCY not in raised
            and in_force(SafetyCategory.EMERGENCY, earlier, self._guard)
        ):
            emergency = self._guard.escalate(SafetyCategory.EMERGENCY, reply.language).message or ""
            if emergency not in text:
                text = f"{text}\n\n{emergency}"
        return replace(reply, text=text)

    @staticmethod
    def _fixed(verdict: SafetyVerdict, *, raised: bool) -> CoachReply:
        logger.info(
            "coach_escalated_input",
            extra={"category": verdict.category, "raised_flag": raised},
        )
        return CoachReply(
            text=verdict.message or "",
            agent=AgentName.HEAD_COACH,
            safety_category=verdict.category,
            raised_flag=raised,
            also=verdict.also,
            language=verdict.language,
        )

    async def reply(
        self,
        message: str,
        ctx: ToolContext,
        consents: ConsentCheck,
        earlier: Conversation = NO_CONVERSATION,
    ) -> CoachReply:
        """Answer one user message, with what was said before it (only ever the same user's).

        ``screen``, then ``answer``: without the health-data or the AI coach consent it raises
        ConsentRequiredError before any routing or model call; crisis messages still get the
        Safety Guard's fixed reply.
        """
        language = await self.language_of(message, ctx)
        escalation = self.screen(message, language, earlier)
        return escalation or await self.answer(message, language, ctx, consents, earlier)

    async def answer(
        self,
        message: str,
        language: str,
        ctx: ToolContext,
        consents: ConsentCheck,
        earlier: Conversation = NO_CONVERSATION,
    ) -> CoachReply:
        """Route a message that passed ``screen`` to its specialist and check the answer. No
        database transaction is open while the model works."""
        for purpose in COACH_PURPOSES:
            if not await consents.has_consent(ctx.user_id, purpose):
                raise ConsentRequiredError(purpose.value)
        if self._classifier is not None:
            await ctx.end_transaction()
            category = await self._classifier.classify(message)
            if category is not SafetyCategory.NONE:
                verdict = self._guard.escalate(category, language)
                raised = stays_in_force(message, category)
                logger.info(
                    "coach_escalated_classifier",
                    extra={"category": category, "raised_flag": raised},
                )
                return CoachReply(
                    text=verdict.message or "",
                    agent=AgentName.HEAD_COACH,
                    safety_category=verdict.category,
                    raised_flag=raised,
                    also=(),
                    language=verdict.language,
                )

        context = self._replayable(earlier, language)
        last = context[-1].reply if context else None
        agent_name = self._router.route(message, last.agent if last else AgentName.HEAD_COACH)
        contract = CONTRACTS[agent_name]
        profile = await ctx.profiles.find_profile(ctx.user_id)
        style = profile.coach_style.value if profile else None
        safe_start = profile is not None and profile.health.safe_start
        try:
            result = await Agent(contract, self._llm, self._registry).run(
                message,
                ctx,
                system_prompt(contract, style, safe_start=safe_start),
                _as_messages(context),
                language=language,
            )
        except LLMError:
            logger.exception("coach_llm_unavailable", extra={"agent": agent_name})
            lang = language if language in _UNAVAILABLE_MESSAGES else "en"
            return CoachReply(
                text=_UNAVAILABLE_MESSAGES[lang],
                agent=agent_name,
                degraded=True,
                language=lang,
            )

        text = result.text[:MAX_REPLY_CHARS]
        output_verdict = self._guard.check_output(text, language)
        if breaks_food_pause(text, earlier, self._guard):
            output_verdict = self._guard.escalate_again(SafetyCategory.EATING_DISORDER, language)
        logger.info(
            "coach_reply",
            extra={
                "agent": agent_name,
                "tools": list(result.tools_used),
                "limits": list(result.limits_hit),
                "tokens": result.tokens_used,
                "output_blocked": not output_verdict.allowed,
            },
        )
        if not output_verdict.allowed:
            return CoachReply(
                text=output_verdict.message or "",
                agent=agent_name,
                tools_used=result.tools_used,
                limits_hit=result.limits_hit,
                safety_category=output_verdict.category,
                language=output_verdict.language,
            )
        return CoachReply(
            text=text,
            agent=agent_name,
            tools_used=result.tools_used,
            limits_hit=result.limits_hit,
            language=text_language(text, language),
        )

    def _replayable(self, earlier: Conversation, language: str) -> list[Turn]:
        """The earlier exchanges the model may see. Both sides pass the guard again, so a message
        or an answer stored before a rule existed stays out."""
        return [
            turn
            for turn in context_turns(earlier)
            if turn.reply
            and self._guard.check_input(turn.message).allowed
            and self._guard.check_output(turn.reply.text, language).allowed
        ]


def _as_messages(turns: list[Turn]) -> list[Message]:
    """Whole exchanges as plain text turns: no ids, no tool calls, no times."""
    return [
        message
        for turn in turns
        if turn.reply
        for message in (
            Message(role="user", content=turn.message),
            Message(role="assistant", content=turn.reply.text),
        )
    ]
