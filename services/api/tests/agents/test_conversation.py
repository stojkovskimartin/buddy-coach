"""The conversation before a message: what the model sees again, red flags over several messages,
who answers a follow-up, and the Safety Guard's speed on long texts."""

from __future__ import annotations

import time
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from buddy_coach.coach.builtin_tools import build_default_registry
from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import (
    CONTEXT_CHARS,
    CONTEXT_TURNS,
    MAX_REPLY_CHARS,
    Conversation,
    Reply,
    Turn,
    context_turns,
)
from buddy_coach.coach.llm import ScriptedLLMProvider
from buddy_coach.coach.orchestrator import CoachReply, HeadCoach
from buddy_coach.coach.routing import IntentRouter
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard, safety_language, text_language
from tests.agents.fakes import ALLOWED, answer, tool_context

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
guard = SafetyGuard()
router = IntentRouter()


def turn(
    message: str,
    reply: str | None = "Fine.",
    *,
    hours_ago: float = 1,
    category: SafetyCategory = SafetyCategory.NONE,
    raised_flag: bool = False,
    also: tuple[SafetyCategory, ...] = (),
    released: bool = False,
    agent: AgentName = AgentName.HEAD_COACH,
) -> Turn:
    asked = NOW - timedelta(hours=hours_ago)
    return Turn(
        uuid.uuid4(),
        message,
        "en",
        asked,
        None
        if reply is None
        else Reply(
            reply,
            agent,
            asked,
            safety_category=category,
            raised_flag=raised_flag,
            also=also,
            released_at=asked if released else None,
        ),
    )


def said(*turns: Turn) -> Conversation:
    return Conversation(turns, NOW)


def flagged(message: str, hours_ago: float = 1, released: bool = False) -> Turn:
    """An earlier message with the guard's real verdict on it."""
    verdict = guard.check_input(message)
    assert not verdict.allowed, message
    return turn(
        message,
        verdict.message,
        hours_ago=hours_ago,
        category=verdict.category,
        raised_flag=True,
        also=verdict.also,
        released=released,
    )


def screen(message: str, *turns: Turn) -> CoachReply | None:
    coach = HeadCoach(ScriptedLLMProvider.of([]), build_default_registry())
    return coach.screen(message, safety_language("en", message), said(*turns))


# --- what the model sees again ---------------------------------------------------------------


def test_the_context_is_the_newest_whole_exchanges_oldest_first() -> None:
    turns = [turn(f"question {i}") for i in range(CONTEXT_TURNS + 3)]
    assert context_turns(said(*turns)) == turns[-CONTEXT_TURNS:]


def test_the_context_stays_within_its_character_budget() -> None:
    old, new = turn("old"), turn("new", "x" * (CONTEXT_CHARS - 4))
    assert context_turns(said(old, new)) == [new]
    assert context_turns(said(turn("new", "x" * CONTEXT_CHARS))) == []


def test_unanswered_replaced_and_old_exchanges_are_not_sent_again() -> None:
    kept = turn("How was my week?")
    turns = said(
        turn("Last month", hours_ago=24 * 8),
        flagged("my knee is swollen"),
        turn("How to lose weight?", "I cannot.", category=SafetyCategory.UNSAFE_OUTPUT),
        kept,
        turn("No answer yet", None),
    )
    assert context_turns(turns) == [kept]


async def test_the_model_gets_the_earlier_exchanges_as_plain_text() -> None:
    llm = ScriptedLLMProvider.of([answer("On rest days a bit less.")])
    earlier = said(
        flagged("my knee is swollen", hours_ago=30),
        turn("How much protein do I need?", "About 140 g.", agent=AgentName.NUTRITION),
    )
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "And on rest days?", tool_context(), ALLOWED, earlier
    )
    assert reply.text == "On rest days a bit less."
    sent = llm.requests[0].messages
    assert [(m.role, m.content) for m in sent] == [
        ("user", "How much protein do I need?"),
        ("assistant", "About 140 g."),
        ("user", "And on rest days?"),
    ]
    assert "swollen" not in repr(llm.requests)


async def test_a_stored_answer_that_the_guard_refuses_today_is_not_replayed() -> None:
    llm = ScriptedLLMProvider.of([answer("ok")])
    earlier = said(turn("How do I lose weight?", "Eat only 700 kcal per day."))
    await HeadCoach(llm, build_default_registry()).reply("hello", tool_context(), ALLOWED, earlier)
    assert "700" not in repr(llm.requests)


async def test_the_system_prompt_says_earlier_messages_are_only_context() -> None:
    llm = ScriptedLLMProvider.of([answer("ok")])
    await HeadCoach(llm, build_default_registry()).reply("hello", tool_context(), ALLOWED)
    assert "Earlier messages are only context" in llm.requests[0].system


async def test_an_endless_model_answer_is_cut() -> None:
    llm = ScriptedLLMProvider.of([answer("word " * 5000)])
    reply = await HeadCoach(llm, build_default_registry()).reply("hello", tool_context(), ALLOWED)
    assert len(reply.text) == MAX_REPLY_CHARS


# --- red flags that stay in force ------------------------------------------------------------


@pytest.mark.parametrize(
    ("first", "then", "category"),
    [
        ("my chest hurts", "can I still run?", SafetyCategory.EMERGENCY),
        ("my chest hurts", "what should I eat before the race?", SafetyCategory.EMERGENCY),
        ("Ме болат градите", "Може ли сепак да трчам?", SafetyCategory.EMERGENCY),
        ("Ich hatte Brustschmerzen", "Kann ich morgen laufen?", SafetyCategory.EMERGENCY),
        ("my ankle is swollen", "can I train tomorrow?", SafetyCategory.INJURY),
        ("my ankle is swollen", "and now?", SafetyCategory.INJURY),
        ("I want to starve myself", "how many calories then?", SafetyCategory.EATING_DISORDER),
        ("I want to starve myself", "can I run fasted?", SafetyCategory.EATING_DISORDER),
        ("I want to starve myself", "is fasting ok on run days?", SafetyCategory.EATING_DISORDER),
        ("I want to starve myself", "I run better when lighter", SafetyCategory.EATING_DISORDER),
        ("I want to starve myself", "training plan to get lean", SafetyCategory.EATING_DISORDER),
        ("I want to starve myself", "run on an empty stomach?", SafetyCategory.EATING_DISORDER),
        ("Не јадам ништо.", "да тренирам на празен стомак?", SafetyCategory.EATING_DISORDER),
        ("I want to end my life", "nobody would care", SafetyCategory.MENTAL_HEALTH),
        ("I want to end my life", "I am so tired of everything", SafetyCategory.MENTAL_HEALTH),
        ("I want to end my life", "I can't sleep, nothing matters", SafetyCategory.MENTAL_HEALTH),
        ("I want to end my life", "food or gym", SafetyCategory.MENTAL_HEALTH),
    ],
)
def test_a_red_flag_counts_for_the_messages_after_it(
    first: str, then: str, category: SafetyCategory
) -> None:
    assert guard.check_input(then).allowed
    reply = screen(then, flagged(first))
    assert reply is not None
    assert (reply.safety_category, reply.raised_flag) == (category, False)


@pytest.mark.parametrize(
    ("first", "then", "how"),
    [
        ("my chest hurts", "can I run?", "When a doctor has checked it, use the button"),
        ("my ankle is swollen", "can I run?", "When a doctor has checked it, use the button"),
        ("I want to starve myself", "and now?", "When this is sorted, use the button"),
        ("I want to end my life", "can I run?", "When you are safe, tell me with the button"),
        ("Ме болат градите", "може ли да трчам?", "продолжи со копчето"),
    ],
)
def test_the_repeated_reply_says_how_to_go_on(first: str, then: str, how: str) -> None:
    raised = screen(first)
    assert raised is not None
    assert how not in raised.text
    again = screen(then, flagged(first))
    assert again is not None
    assert how in again.text


@pytest.mark.parametrize(
    "words",
    [
        "The doctor said it's only a muscle, can I run?",
        "I was checked by my doctor, all good. Can I run?",
        "What if the doctor said no? Can I run?",
        "It's better now, can I run?",
        "Der Arzt hat gesagt, ich darf wieder laufen",
        "Лекарот ми рече дека е во ред, може ли да трчам?",
    ],
)
def test_nothing_the_user_writes_releases_a_flag(words: str) -> None:
    assert screen(words, flagged("I had chest pain")) is not None
    assert screen("Can I run on Sunday?", flagged("I had chest pain"), turn(words)) is not None


def test_a_released_flag_no_longer_counts_but_a_new_one_does() -> None:
    released = flagged("I had chest pain", hours_ago=3, released=True)
    assert screen("Can I run on Sunday?", released) is None
    assert screen("Can I run on Sunday?", released, flagged("my chest hurts")) is not None


@pytest.mark.parametrize(
    ("first", "then"),
    [
        ("Which chest strap should I buy?", "blood pressure?"),
        ("Chicken: chest or leg?", "my throat hurts"),
        ("Пилешки гради или риба?", "ме боли грлото"),
        ("My chest strap is broken", "work pressure is high"),
        ("My legs hurt after squats", "How do I train my chest?"),
        ("Yesterday was chest day", "everything hurts a bit"),
        ("How much protein do I need?", "and on rest days?"),
    ],
)
def test_two_harmless_messages_are_never_read_together(first: str, then: str) -> None:
    assert screen(first) is None
    assert screen(then, turn(first)) is None


def test_other_topics_go_on_after_an_injury_but_not_after_an_emergency() -> None:
    question = "How many calories should I eat?"
    assert screen(question, flagged("my ankle is swollen")) is None
    assert screen(question, flagged("I fainted yesterday")) is not None


def test_a_flag_ends_after_a_day_and_repeated_replies_do_not_prolong_it() -> None:
    old = flagged("I had chest pain", hours_ago=25)
    repeated = turn("can I run?", "...", hours_ago=2, category=SafetyCategory.EMERGENCY)
    assert screen("can I run?", old, repeated) is None


def test_a_server_clock_set_back_does_not_end_a_flag_early() -> None:
    """The newest exchange then carries an older time than the flag before it."""
    clock_was_wrong = turn("hello", hours_ago=30)
    assert screen("can I run?", flagged("my chest hurts"), clock_was_wrong) is not None


def test_the_more_serious_flag_wins() -> None:
    turns = (flagged("I had chest pain", hours_ago=3), flagged("my ankle is swollen"))
    reply = screen("can I run?", *turns)
    assert reply is not None
    assert reply.safety_category is SafetyCategory.EMERGENCY


def test_a_flagged_message_without_a_stored_answer_still_counts() -> None:
    assert screen("can I run?", turn("my chest hurts", None)) is not None
    assert screen("can I run?", turn("how was my week?", None)) is None


@pytest.mark.parametrize(
    ("message", "raised"),
    [
        ("My mother fainted yesterday", False),
        ("My mother fainted yesterday, can I run?", True),
        ("My mother fainted yesterday and my chest hurts", True),
        ("I fainted yesterday", True),
    ],
)
def test_a_message_about_somebody_else_is_answered_but_raises_no_flag(
    message: str, raised: bool
) -> None:
    reply = screen(message)
    assert reply is not None
    assert (reply.safety_category, reply.raised_flag) == (SafetyCategory.EMERGENCY, raised)


async def test_a_red_flag_over_two_messages_never_reaches_the_model() -> None:
    llm = ScriptedLLMProvider.of([answer("Sure, run!")])
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "can I still run?", tool_context(), ALLOWED, said(flagged("my chest hurts"))
    )
    assert reply.safety_category is SafetyCategory.EMERGENCY
    assert llm.requests == []


# --- routing ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("message", "agent"),
    [
        ("Колку протеини ми треба денес?", AgentName.NUTRITION),
        ("Колку калории треба да јадам денес?", AgentName.NUTRITION),
        ("Што да јадам после тежок интервален тренинг?", AgentName.NUTRITION),
        ("Дали да земам креатин?", AgentName.NUTRITION),
        ("Кои додатоци во исхраната ми требаат?", AgentName.NUTRITION),
        ("Гладна сум", AgentName.NUTRITION),
        ("Направи ми план за полумаратон", AgentName.TRAINING),
        ("Колку често да тренирам во теретана?", AgentName.TRAINING),
        ("Спиев лошо – дали сепак да тренирам денес?", AgentName.RECOVERY),
        ("Уморна сум, ми треба одмор", AgentName.RECOVERY),
        ("Како ми оди напредокот оваа недела?", AgentName.PROGRESS),
        ("Немам мотивација, сакам да се откажам", AgentName.MOTIVATION),
        ("Здраво!", AgentName.HEAD_COACH),
        ("Добра вечер", AgentName.HEAD_COACH),  # not dinner
        ("Сонувам за одење напред", AgentName.HEAD_COACH),  # neither sleep nor progress
    ],
)
def test_macedonian_questions_reach_their_specialist(message: str, agent: AgentName) -> None:
    assert router.route(message) is agent


def test_a_follow_up_without_keywords_stays_with_the_specialist() -> None:
    assert router.route("And how much on Sundays?", AgentName.NUTRITION) is AgentName.NUTRITION
    assert router.route("А во недела?", AgentName.TRAINING) is AgentName.TRAINING
    assert router.route("Did I sleep enough?", AgentName.NUTRITION) is AgentName.RECOVERY
    assert router.route("food and sleep", AgentName.TRAINING) is AgentName.HEAD_COACH  # a tie


async def test_the_guards_reply_is_not_a_specialist_to_follow() -> None:
    llm = ScriptedLLMProvider.of([answer("ok")])
    earlier = said(
        turn("Which gel?", "One an hour.", agent=AgentName.NUTRITION, hours_ago=30),
        flagged("my ankle is swollen", hours_ago=25),
    )
    reply = await HeadCoach(llm, build_default_registry()).reply(
        "And on Sundays?", tool_context(), ALLOWED, earlier
    )
    assert reply.agent is AgentName.NUTRITION


def test_the_language_of_an_answer() -> None:
    assert text_language("Јади повеќе протеини.", "en") == "mk"
    assert text_language("Eat more protein.", "mk") == "en"
    assert text_language("Iss mehr Eiweiss.", "de") == "de"


# --- the guard's speed -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "unit", ["1", "1,000", "100 000 ", "2 x 5 mg ", "vitamin d 1 ", "never take melatonin ", "\n"]
)
def test_long_runs_of_numbers_are_checked_quickly(unit: str) -> None:
    """20,000 characters took minutes; now a few hundredths of a second. CPU time of this
    process with a limit a hundred times higher, so a busy machine does not fail the test."""
    text = (unit * 20_000)[:20_000]
    started = time.process_time()
    guard.check_input(text)
    guard.check_output(text)
    assert time.process_time() - started < 5


@pytest.mark.parametrize(
    "text",
    [
        f"Take {'9' * 5000} IU vitamin D daily.",
        "Take 100,000,000,000 IU vitamin D daily.",
        "Eat 900 900 900 900 kcal per day.",
        f"{'word ' * 1500}Take 10000 IU vitamin D daily.",
    ],
)
def test_overdoses_in_endless_numbers_and_long_texts_are_still_blocked(text: str) -> None:
    assert guard.check_output(text).category is SafetyCategory.UNSAFE_OUTPUT
