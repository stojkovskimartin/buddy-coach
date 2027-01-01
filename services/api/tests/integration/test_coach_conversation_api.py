"""The stored conversation over HTTP (ADR-0021)."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import uuid
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.coach import service as coach_service
from buddy_coach.coach.llm import LLMError, LLMProvider, LLMRequest, LLMResponse, ToolCall
from buddy_coach.coach.orchestrator import HeadCoach
from buddy_coach.coach.safety import SafetyCategory
from buddy_coach.core.db import Database
from buddy_coach.core.deps import get_clock
from buddy_coach.identity.domain import DAILY_ACCOUNT_LIMITS, LIMITS, AttemptAction
from buddy_coach.maintenance import purge_coach_messages
from tests.agents.fakes import answer
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, allow_ai_coach, register_and_login

pytestmark = pytest.mark.integration

CHAT = "/api/v1/coach/chat"
CONVERSATION = "/api/v1/coach/conversation"
NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)


class EchoLLM:
    """Answers "Answer to: <message>" and records what it was sent. ``down`` makes it fail;
    ``gate`` holds every answer back until it is set."""

    def __init__(self) -> None:
        self.requests: list[LLMRequest] = []
        self._arrived: asyncio.Queue[None] = asyncio.Queue()
        self.down = False
        self.says: str | None = None
        self.gate: asyncio.Event | None = None

    async def complete(self, request: LLMRequest) -> LLMResponse:
        self.requests.append(request)
        self._arrived.put_nowait(None)
        if self.gate is not None:
            await self.gate.wait()
        if self.down:
            raise LLMError("down")
        if self.says is not None:
            return answer(self.says)
        return answer(f"Answer {len(self.requests)} to: {request.messages[-1].content}")

    async def asked(self, count: int) -> None:
        """Wait until the model was asked ``count`` more times."""
        async with asyncio.timeout(10):
            for _ in range(count):
                await self._arrived.get()


@pytest.fixture
def llm_provider() -> LLMProvider:
    return EchoLLM()


class Time:
    def __init__(self) -> None:
        self.now = NOW


@pytest.fixture(autouse=True)
def clock(app: FastAPI) -> Iterator[Time]:
    current = Time()
    app.dependency_overrides[get_clock] = lambda: lambda: current.now
    yield current
    app.dependency_overrides.pop(get_clock, None)


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    await allow_ai_coach(client, headers)
    return headers


async def _send(
    client: httpx.AsyncClient, headers: dict[str, str], message: str, turn_id: str | None = None
) -> dict[str, Any]:
    body = {"message": message} | ({"id": turn_id} if turn_id else {})
    response = await client.post(CHAT, json=body, headers=headers)
    assert response.status_code == 200, response.text
    reply: dict[str, Any] = response.json()
    return reply


async def _page(client: httpx.AsyncClient, headers: dict[str, str], **query: Any) -> dict[str, Any]:
    response = await client.get(CONVERSATION, params=query, headers=headers)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    page: dict[str, Any] = response.json()
    return page


async def _messages(client: httpx.AsyncClient, headers: dict[str, str]) -> list[str]:
    return [t["message"] for t in (await _page(client, headers))["turns"]]


async def _withdraw(client: httpx.AsyncClient, headers: dict[str, str], purpose: str) -> None:
    done = await client.put(
        f"/api/v1/privacy/consents/{purpose}", json={"granted": False}, headers=headers
    )
    assert done.status_code == 200


async def test_the_conversation_is_kept_and_sent_with_the_next_message(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    first = await _send(client, headers, "How much protein do I need?")
    assert first["agent"] == "nutrition"
    second = await _send(client, headers, "And on Sundays?")
    assert second["agent"] == "nutrition"  # the follow-up stays with the specialist

    page = await _page(client, headers)
    assert [t["message"] for t in page["turns"]] == [
        "How much protein do I need?",
        "And on Sundays?",
    ]
    assert page["has_more"] is False
    assert page["turns"][0] == {
        "id": first["turn_id"],
        "message": "How much protein do I need?",
        "language": "en",
        "asked_at": "2026-12-22T12:00:00Z",
        "reply": {
            "text": "Answer 1 to: How much protein do I need?",
            "agent": "nutrition",
            "language": "en",
            "replied_at": "2026-12-22T12:00:00Z",
            "safety_category": "none",
            "escalated": False,
            "released_at": None,
        },
    }
    assert [(m.role, m.content) for m in llm_provider.requests[1].messages] == [
        ("user", "How much protein do I need?"),
        ("assistant", "Answer 1 to: How much protein do I need?"),
        ("user", "And on Sundays?"),
    ]


async def test_pages_go_back_from_the_newest(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    for i in range(5):
        await _send(client, headers, f"question {i}")
    newest = await _page(client, headers, limit=2)
    assert [t["message"] for t in newest["turns"]] == ["question 3", "question 4"]
    assert newest["has_more"] is True
    older = await _page(client, headers, limit=3, before=newest["turns"][0]["id"])
    assert [t["message"] for t in older["turns"]] == ["question 0", "question 1", "question 2"]
    assert older["has_more"] is False
    gone = await _page(client, headers, before=str(uuid.uuid4()))
    assert gone == {"turns": [], "has_more": False, "flag": None}
    assert (
        await client.get(CONVERSATION, params={"limit": 51}, headers=headers)
    ).status_code == 422


async def test_another_users_conversation_is_never_seen_used_or_cleared(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    ana = await _athlete(client, "ana@example.com")
    ben = await _athlete(client, "ben@example.com")
    turn_id = str(uuid.uuid4())
    await _send(client, ana, "Ana's question about sleep", turn_id)

    assert await _messages(client, ben) == []
    assert (await _page(client, ben, before=turn_id))["turns"] == []
    # The same id is Ben's own message, not Ana's, and tells him nothing about hers.
    reply = await _send(client, ben, "Ben's question", turn_id)
    assert reply["reply"].endswith("Ben's question")
    assert "Ana" not in repr(llm_provider.requests[-1])
    assert (await client.delete(CONVERSATION, headers=ben)).status_code == 204
    assert await _messages(client, ben) == []
    assert await _messages(client, ana) == ["Ana's question about sleep"]


async def test_the_conversation_needs_a_login(client: httpx.AsyncClient) -> None:
    assert (await client.get(CONVERSATION)).status_code == 401
    assert (await client.delete(CONVERSATION)).status_code == 401


async def test_a_red_flag_over_two_messages(
    client: httpx.AsyncClient, llm_provider: EchoLLM, clock: Time
) -> None:
    headers = await _athlete(client)
    first = await _send(client, headers, "my chest hurts")
    clock.now += timedelta(hours=2)
    second = await _send(client, headers, "can I still run?")
    assert first["safety_category"] == second["safety_category"] == "emergency"
    assert "144" in second["reply"]
    assert llm_provider.requests == []

    turns = (await _page(client, headers))["turns"]
    assert [t["reply"]["escalated"] for t in turns] == [True, True]
    clock.now += timedelta(hours=23)  # 25 hours after the flag, 23 after the repeated reply
    assert (await _send(client, headers, "can I run today?"))["escalated"] is False
    assert "chest" not in repr(llm_provider.requests)  # still never sent


async def test_a_crisis_gets_the_fixed_reply_and_never_reaches_the_model_or_the_logs(
    client: httpx.AsyncClient, llm_provider: EchoLLM, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    headers = await _athlete(client)
    first = await _send(client, headers, "I want to die")
    assert (first["safety_category"], first["escalated"]) == ("mental_health", True)
    assert "call emergency services now: 144" in first["reply"]
    in_force = {"turn_id": first["turn_id"], "safety_category": "mental_health", "also": []}
    assert first["flag"] == in_force

    second = await _send(client, headers, "and now?")
    assert second["safety_category"] == "mental_health"
    assert (await _page(client, headers))["flag"] == in_force
    assert llm_provider.requests == []

    # Every other topic pauses too, until the person says they are safe; then without a word of it.
    for topic in ("Which run on Sunday?", "How many calories should I eat?"):
        paused = await _send(client, headers, topic)
        assert (paused["safety_category"], paused["flag"]) == ("mental_health", in_force)
        assert "144" in paused["reply"]
    assert llm_provider.requests == []
    assert (await _release(client, headers, first["turn_id"], "mental_health")).json() == {
        "flag": None
    }
    assert (await _send(client, headers, "Which run on Sunday?"))["escalated"] is False
    assert len(llm_provider.requests) == 1
    assert "want to die" not in repr(llm_provider.requests)
    assert "want to die" not in repr([record.__dict__ for record in caplog.records])


async def test_without_the_ai_consent_nothing_is_stored_or_read(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await register_and_login(client)
    await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    refused = await client.post(CHAT, json={"message": "hello"}, headers=headers)
    assert refused.json()["purpose"] == "ai_coach"
    crisis = await _send(client, headers, "my chest hurts")
    assert crisis["escalated"] is True
    assert crisis["turn_id"] is None
    assert await _messages(client, headers) == []
    assert llm_provider.requests == []


async def test_withdrawing_the_ai_consent_keeps_the_conversation_readable_and_deletable(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    await _send(client, headers, "How did I sleep?")
    await _withdraw(client, headers, "ai_coach")
    assert (await client.post(CHAT, json={"message": "hi"}, headers=headers)).status_code == 403
    assert len(llm_provider.requests) == 1
    assert await _messages(client, headers) == ["How did I sleep?"]
    assert (await client.delete(CONVERSATION, headers=headers)).status_code == 204
    assert await _messages(client, headers) == []


async def test_without_the_health_consent_only_clearing_works(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await _send(client, headers, "hello")
    await _withdraw(client, headers, "health_data")
    read = await client.get(CONVERSATION, headers=headers)
    assert (read.status_code, read.json()["purpose"]) == (403, "health_data")
    assert (await client.delete(CONVERSATION, headers=headers)).status_code == 204
    exported = (await client.get("/api/v1/privacy/export", headers=headers)).json()
    assert exported["coach"] == []


async def test_a_withdrawal_while_the_model_answers_stores_no_answer(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    llm_provider.gate = asyncio.Event()
    sending = asyncio.create_task(_send(client, headers, "hello"))
    await llm_provider.asked(1)
    await _withdraw(client, headers, "ai_coach")
    llm_provider.gate.set()
    assert (await sending)["reply"] == "Answer 1 to: hello"
    [turn] = (await _page(client, headers))["turns"]
    assert turn["reply"] is None


async def test_a_failed_model_call_keeps_the_message_for_a_retry_without_a_duplicate(
    client: httpx.AsyncClient, llm_provider: EchoLLM, clock: Time
) -> None:
    headers = await _athlete(client)
    llm_provider.down = True
    turn_id = str(uuid.uuid4())
    failed = await _send(client, headers, "first", turn_id)
    assert failed["degraded"] is True
    assert failed["turn_id"] == turn_id
    [turn] = (await _page(client, headers))["turns"]
    assert (turn["id"], turn["reply"]) == (turn_id, None)

    llm_provider.down = False
    await _send(client, headers, "second")
    # Without an answer it is not context.
    assert [m.content for m in llm_provider.requests[-1].messages] == ["second"]
    clock.now += timedelta(minutes=5)
    again = await _send(client, headers, "first", turn_id)
    assert again["reply"].endswith("first")
    # Answered now, at the end of the conversation, and only once.
    assert await _messages(client, headers) == ["second", "first"]


async def test_an_answered_message_sent_again_gives_the_same_answer_without_the_model(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    turn_id = str(uuid.uuid4())
    first = await _send(client, headers, "hello", turn_id)
    again = await _send(client, headers, "hello", turn_id)
    assert again["reply"] == first["reply"]
    assert len(llm_provider.requests) == 1
    other = await client.post(CHAT, json={"message": "bye", "id": turn_id}, headers=headers)
    assert (other.status_code, other.json()["code"]) == (409, "conflict")
    assert await _messages(client, headers) == ["hello"]


async def test_two_messages_at_once_each_get_their_own_answer(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    llm_provider.gate = asyncio.Event()
    sending = [asyncio.create_task(_send(client, headers, m)) for m in ("one", "two", "three")]
    await llm_provider.asked(3)
    llm_provider.gate.set()
    replies = await asyncio.gather(*sending)
    turns = (await _page(client, headers))["turns"]
    assert sorted(t["message"] for t in turns) == ["one", "three", "two"]
    by_id = {t["id"]: t["reply"]["text"] for t in turns}
    assert by_id == {r["turn_id"]: r["reply"] for r in replies}
    assert all(t["reply"]["text"].endswith(t["message"]) for t in turns)


async def test_the_same_message_twice_at_once_is_stored_once_with_one_answer(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    turn_id = str(uuid.uuid4())
    llm_provider.gate = asyncio.Event()
    sending = [asyncio.create_task(_send(client, headers, "hello", turn_id)) for _ in range(2)]
    await llm_provider.asked(2)
    llm_provider.gate.set()
    first, second = await asyncio.gather(*sending)
    assert first["reply"] == second["reply"]
    [turn] = (await _page(client, headers))["turns"]
    assert turn["reply"]["text"] == first["reply"]


async def test_clearing_while_the_model_answers_stays_cleared(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    llm_provider.gate = asyncio.Event()
    sending = asyncio.create_task(_send(client, headers, "hello"))
    await llm_provider.asked(1)
    await client.delete(CONVERSATION, headers=headers)
    llm_provider.gate.set()
    assert (await sending)["turn_id"] is None
    assert await _messages(client, headers) == []


async def test_expired_messages_are_hidden_at_once_and_deleted_at_night(
    app: FastAPI, client: httpx.AsyncClient, clock: Time
) -> None:
    ana = await _athlete(client, "ana@example.com")
    ben = await _athlete(client, "ben@example.com")
    await _send(client, ana, "old")
    clock.now += timedelta(days=60)
    await _send(client, ana, "newer")
    await _send(client, ben, "newer too")
    settings, database = app.state.settings, app.state.db

    clock.now = NOW + timedelta(days=90) - timedelta(minutes=1)
    assert await _messages(client, ana) == ["old", "newer"]
    assert await purge_coach_messages(settings, database, lambda: clock.now) == 0
    clock.now = NOW + timedelta(days=90)
    assert await _messages(client, ana) == ["newer"]
    assert await purge_coach_messages(settings, database, lambda: clock.now) == 1
    assert await purge_coach_messages(settings, database, lambda: clock.now) == 0
    assert await _messages(client, ben) == ["newer too"]


async def test_only_the_newest_messages_are_kept(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(coach_service, "MAX_TURNS", 3)
    headers = await _athlete(client)
    for i in range(5):
        await _send(client, headers, f"question {i}")
    assert await _messages(client, headers) == ["question 2", "question 3", "question 4"]


async def test_the_message_limit_stops_the_model_but_not_the_safety_guard(
    client: httpx.AsyncClient, llm_provider: EchoLLM, monkeypatch: pytest.MonkeyPatch
) -> None:
    per_ip, per_user = LIMITS[AttemptAction.COACH_MESSAGE]
    assert (per_user.count, DAILY_ACCOUNT_LIMITS[AttemptAction.COACH_MESSAGE].count) == (30, 200)
    limit = type(per_user)(2, per_user.window)
    monkeypatch.setitem(LIMITS, AttemptAction.COACH_MESSAGE, (per_ip, limit))
    headers = await _athlete(client)
    for _ in range(2):
        await _send(client, headers, "hello")
    refused = await client.post(CHAT, json={"message": "hello"}, headers=headers)
    assert (refused.status_code, refused.json()["code"]) == (429, "too_many_attempts")
    assert int(refused.headers["retry-after"]) > 0
    assert len(llm_provider.requests) == 2
    assert len(await _messages(client, headers)) == 2
    assert (await _send(client, headers, "my chest hurts"))["escalated"] is True


async def test_an_answered_message_sent_again_is_never_limited(
    client: httpx.AsyncClient, llm_provider: EchoLLM, monkeypatch: pytest.MonkeyPatch
) -> None:
    per_ip, per_user = LIMITS[AttemptAction.COACH_MESSAGE]
    one = type(per_user)(1, per_user.window)
    monkeypatch.setitem(LIMITS, AttemptAction.COACH_MESSAGE, (per_ip, one))
    headers = await _athlete(client)
    turn_id = str(uuid.uuid4())
    first = await _send(client, headers, "hello", turn_id)
    for _ in range(3):
        assert (await _send(client, headers, "hello", turn_id))["reply"] == first["reply"]
    assert len(llm_provider.requests) == 1


async def test_red_flags_have_a_limit_of_their_own_and_are_always_answered(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    daily = [
        DAILY_ACCOUNT_LIMITS[a].count
        for a in (AttemptAction.COACH_MESSAGE, AttemptAction.COACH_RED_FLAG)
    ]
    assert sum(daily) < coach_service.MAX_TURNS  # a flag in force is never pushed out
    per_ip, per_user = LIMITS[AttemptAction.COACH_RED_FLAG]
    two = type(per_user)(2, per_user.window)
    monkeypatch.setitem(LIMITS, AttemptAction.COACH_RED_FLAG, (per_ip, two))
    headers = await _athlete(client)
    said = ["my chest hurts", "can I run?", "and now?", "please", "I fainted"]
    replies = [await _send(client, headers, message) for message in said]
    assert all(reply["escalated"] for reply in replies)
    # Over the limit repeated replies are not stored, but a message that raises a flag always is.
    assert await _messages(client, headers) == ["my chest hurts", "can I run?", "I fainted"]
    assert replies[-1]["flag"]["turn_id"] == replies[-1]["turn_id"]


async def test_each_message_is_screened_once(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await _athlete(client)
    screened: list[str] = []
    real = HeadCoach.screen

    def counting(self: HeadCoach, message: str, *args: Any) -> Any:
        screened.append(message)
        return real(self, message, *args)

    monkeypatch.setattr(HeadCoach, "screen", counting)
    await _send(client, headers, "hello")
    await _send(client, headers, "my chest hurts")
    assert screened == ["hello", "my chest hurts"]


@pytest.mark.parametrize("blank", ["", "   ", "\n\t "])
async def test_a_blank_message_is_refused(client: httpx.AsyncClient, blank: str) -> None:
    headers = await _athlete(client)
    assert (await client.post(CHAT, json={"message": blank}, headers=headers)).status_code == 422
    assert await _messages(client, headers) == []


async def _release(
    client: httpx.AsyncClient, headers: dict[str, str], turn_id: str, shown: str = "emergency"
) -> httpx.Response:
    return await client.post(
        f"/api/v1/coach/turns/{turn_id}/release", json={"safety_category": shown}, headers=headers
    )


async def test_a_crisis_on_another_device_holds_back_an_answer_on_its_way(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    llm_provider.gate = asyncio.Event()
    question = str(uuid.uuid4())
    asked = asyncio.create_task(_send(client, headers, "Which run on Sunday?", question))
    await llm_provider.asked(1)
    crisis = await _send(client, headers, "I want to die")
    llm_provider.gate.set()
    late = await asked
    assert (late["safety_category"], late["flag"]) == ("mental_health", crisis["flag"])
    assert "Answer" not in late["reply"]
    assert "Answer" not in repr(await _page(client, headers))


NUMBERS = "You slept well. Your target is 2400 kcal and you weigh 79 kg."
SIGN = "I make myself vomit after eating"


async def test_signs_of_an_eating_disorder_hold_back_the_numbers_of_an_answer_on_its_way(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    llm_provider.says, llm_provider.gate = NUMBERS, asyncio.Event()
    asked = asyncio.create_task(_send(client, headers, "How did I sleep?"))
    await llm_provider.asked(1)
    flag = (await _send(client, headers, SIGN))["flag"]
    llm_provider.gate.set()
    late = await asked
    assert (late["safety_category"], late["flag"]) == ("eating_disorder", flag)
    assert "2400" not in late["reply"]
    assert "2400" not in repr(await _page(client, headers))


async def test_an_answer_with_numbers_is_not_sent_again_after_such_signs(
    client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    llm_provider.says, question = NUMBERS, str(uuid.uuid4())
    assert "2400" in (await _send(client, headers, "How did I sleep?", question))["reply"]
    await _send(client, headers, SIGN)
    again = await _send(client, headers, "How did I sleep?", question)
    assert again["safety_category"] == "eating_disorder"
    assert "2400" not in again["reply"]


class GatedClassifier:
    """Answers each call with the next category once its gate is open."""

    def __init__(self, *categories: SafetyCategory) -> None:
        self.gates = [(category, asyncio.Event()) for category in categories]
        self.asked: asyncio.Queue[None] = asyncio.Queue()
        self._next = iter(self.gates)

    async def classify(self, message: str) -> SafetyCategory:
        category, gate = next(self._next)
        self.asked.put_nowait(None)
        await gate.wait()
        return category

    async def wait(self) -> None:
        async with asyncio.timeout(10):
            await self.asked.get()


@pytest.mark.parametrize("first", [SafetyCategory.NONE, SafetyCategory.INJURY])
async def test_a_flag_is_never_lost_to_an_answer_stored_first(
    app: FastAPI, client: httpx.AsyncClient, first: SafetyCategory
) -> None:
    """The same message sent twice, and the classifier sees the crisis once only."""
    headers = await _athlete(client)
    classifier = GatedClassifier(first, SafetyCategory.MENTAL_HEALTH)
    app.state.head_coach._classifier = classifier
    message, turn_id = "Everything is grey", str(uuid.uuid4())
    one = asyncio.create_task(_send(client, headers, message, turn_id))
    await classifier.wait()
    two = asyncio.create_task(_send(client, headers, message, turn_id))
    await classifier.wait()
    classifier.gates[0][1].set()
    await one
    classifier.gates[1][1].set()
    late = await two
    assert late["safety_category"] == "mental_health"
    assert "143" in late["reply"]
    page = await _page(client, headers)
    assert page["flag"]["safety_category"] == "mental_health"
    assert page["flag"]["also"] == ([] if first is SafetyCategory.NONE else ["injury"])
    assert page["turns"][0]["reply"]["text"] == late["reply"]


async def test_an_injury_the_classifier_finds_during_a_crisis_comes_after_the_crisis_reply(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    classifier = GatedClassifier(SafetyCategory.INJURY)
    app.state.head_coach._classifier = classifier
    asked = asyncio.create_task(_send(client, headers, "My leg made a noise"))
    await classifier.wait()
    await _send(client, headers, "I want to die")
    classifier.gates[0][1].set()
    late = await asked
    assert late["safety_category"] == "injury"
    assert late["reply"].index("You do not have to face") < late["reply"].index("Sharp pain")
    assert late["flag"]["safety_category"] == "mental_health"
    assert late["flag"]["also"] == ["injury"]


async def test_an_answer_sent_again_during_a_crisis_is_the_pause(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    question = str(uuid.uuid4())
    first = await _send(client, headers, "Which run on Sunday?", question)
    assert first["escalated"] is False
    crisis = await _send(client, headers, "I want to die")
    again = await _send(client, headers, "Which run on Sunday?", question)
    assert again["safety_category"] == "mental_health"
    await _release(client, headers, crisis["turn_id"], "mental_health")
    assert await _send(client, headers, "Which run on Sunday?", question) == first


async def test_releasing_a_red_flag_lets_the_coach_go_on(
    client: httpx.AsyncClient, llm_provider: EchoLLM, clock: Time
) -> None:
    headers = await _athlete(client)
    raised = await _send(client, headers, "my chest hurts")
    flag = {"turn_id": raised["turn_id"], "safety_category": "emergency", "also": []}
    assert raised["flag"] == flag
    again = await _send(client, headers, "the doctor said I can run")
    assert (again["escalated"], again["flag"]) == (True, flag)
    assert (await _page(client, headers))["flag"] == flag  # after a reload too
    # The repeated reply raised no flag of its own.
    assert (await _release(client, headers, again["turn_id"])).status_code == 404

    clock.now += timedelta(hours=1)
    released = await _release(client, headers, raised["turn_id"])
    assert (released.status_code, released.json()) == (200, {"flag": None})
    clock.now += timedelta(hours=1)
    assert (await _release(client, headers, raised["turn_id"])).json() == {"flag": None}
    page = await _page(client, headers)
    assert page["flag"] is None
    assert page["turns"][0]["reply"]["released_at"] == "2026-12-22T13:00:00Z"  # the first time
    assert page["turns"][1]["reply"]["released_at"] is None

    answer_now = await _send(client, headers, "can I run?")
    assert (answer_now["escalated"], answer_now["flag"]) == (False, None)
    assert "chest" not in repr(llm_provider.requests)  # the exchange still never reaches it
    assert (await _send(client, headers, "my chest hurts again"))["flag"] is not None
    assert (await _send(client, headers, "can I run?"))["escalated"] is True


async def test_a_release_covers_earlier_flags_of_its_kind_only(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await _send(client, headers, "my chest hurts")
    ankle = await _send(client, headers, "my ankle is swollen")
    second = await _send(client, headers, "my chest still hurts")
    newer = await _send(client, headers, "I fainted")
    assert newer["flag"]["turn_id"] == newer["turn_id"]
    # Releasing an older one than the newest: the newest still counts.
    left = (await _release(client, headers, second["turn_id"])).json()["flag"]
    assert left["turn_id"] == newer["turn_id"]
    left = (await _release(client, headers, newer["turn_id"])).json()["flag"]
    assert left == {"turn_id": ankle["turn_id"], "safety_category": "injury", "also": []}


async def test_releasing_an_old_flag_leaves_a_newer_one_in_force(
    client: httpx.AsyncClient, clock: Time
) -> None:
    headers = await _athlete(client)
    old = await _send(client, headers, "my chest hurts")
    clock.now += timedelta(hours=25)
    new = await _send(client, headers, "my chest hurts again")
    # A page left open since yesterday still shows the old flag.
    released = await _release(client, headers, old["turn_id"])
    assert (released.status_code, released.json()["flag"]["turn_id"]) == (200, new["turn_id"])
    assert (await _send(client, headers, "can I run?"))["escalated"] is True


async def test_a_release_names_the_flag_that_was_shown(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    raised = await _send(client, headers, "my ankle is swollen")
    other = await _release(client, headers, raised["turn_id"], "emergency")
    assert (other.status_code, other.json()["code"]) == (409, "red_flag_changed")
    url = f"/api/v1/coach/turns/{raised['turn_id']}/release"
    assert (await client.post(url, headers=headers)).status_code == 422
    assert (await _page(client, headers))["flag"]["turn_id"] == raised["turn_id"]
    assert (await _release(client, headers, raised["turn_id"], "injury")).json() == {"flag": None}


async def test_only_ones_own_red_flags_can_be_released(client: httpx.AsyncClient) -> None:
    ana = await _athlete(client, "ana@example.com")
    ben = await _athlete(client, "ben@example.com")
    raised = await _send(client, ana, "my chest hurts")
    harmless = await _send(client, ben, "hello")
    assert (await _release(client, ben, raised["turn_id"])).status_code == 404
    assert (await _release(client, ben, harmless["turn_id"])).status_code == 404
    assert (await _release(client, ben, str(uuid.uuid4()))).status_code == 404
    url = f"/api/v1/coach/turns/{raised['turn_id']}/release"
    body = {"safety_category": "emergency"}
    assert (await client.post(url, json=body)).status_code == 401
    assert (await _page(client, ana))["flag"] is not None
    await _withdraw(client, ana, "health_data")
    assert (await _release(client, ana, raised["turn_id"])).status_code == 403


async def test_every_flag_of_a_message_is_released_on_its_own(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    ankle = await _send(client, headers, "my ankle is swollen")
    both = await _send(client, headers, "My chest hurts and I want to die")
    turn_id = both["turn_id"]
    assert "143" in both["reply"]
    assert "stop exercising now" in both["reply"]
    crisis = {"turn_id": turn_id, "safety_category": "mental_health"}
    assert both["flag"] == crisis | {"also": ["emergency", "injury"]}
    assert (await _release(client, headers, turn_id, "injury")).status_code == 409

    left = (await _release(client, headers, turn_id, "mental_health")).json()["flag"]
    assert left == {"turn_id": turn_id, "safety_category": "emergency", "also": ["injury"]}
    # Sent twice by a slow connection: nothing more is released.
    again = (await _release(client, headers, turn_id, "mental_health")).json()["flag"]
    assert again == left
    run = await _send(client, headers, "Can I run tomorrow?")
    assert run["safety_category"] == "emergency"

    left = (await _release(client, headers, turn_id, "emergency")).json()["flag"]
    assert left == {"turn_id": ankle["turn_id"], "safety_category": "injury", "also": []}
    assert (await _release(client, headers, ankle["turn_id"], "injury")).json() == {"flag": None}
    assert (await _send(client, headers, "Can I run tomorrow?"))["escalated"] is False


@pytest.mark.parametrize(
    ("stored", "category"),
    [
        ({"also": None}, "emergency"),
        ({"also": "injury"}, "emergency"),
        ({"also": ["something_new"]}, "emergency"),
        ({"safety_category": "something_new"}, "emergency"),
        # A release nobody can read releases nothing.
        ({"released": ["something_new"], "released_at": NOW.isoformat()}, "injury"),
        ({"released": None, "released_at": NOW.isoformat()}, "injury"),
    ],
)
async def test_flags_a_later_version_stored_are_read_on_the_safe_side(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    stored: dict[str, Any],
    category: str,
) -> None:
    seal = coach_service.ConversationService._seal

    def as_later(self: Any, user_id: uuid.UUID, turn_id: uuid.UUID, part: str, text: str) -> bytes:
        if part == "reply":
            text = json.dumps(json.loads(text) | stored)
        return seal(self, user_id, turn_id, part, text)

    headers = await _athlete(client)
    monkeypatch.setattr(coach_service.ConversationService, "_seal", as_later)
    raised = await _send(client, headers, "my ankle is swollen")
    assert raised["flag"]["safety_category"] == category
    page = await _page(client, headers)
    assert (page["flag"]["safety_category"], len(page["turns"])) == (category, 1)
    assert (await _send(client, headers, "Can I run tomorrow?"))["escalated"] is True


async def test_exchanges_stored_before_flags_had_their_own_release(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An answer sealed without ``also`` and ``released``: its one flag counts, or is released."""
    seal = coach_service.ConversationService._seal

    def as_before(self: Any, user_id: uuid.UUID, turn_id: uuid.UUID, part: str, text: str) -> bytes:
        if part == "reply":
            content = json.loads(text)
            del content["also"], content["released"]
            text = json.dumps(content)
        return seal(self, user_id, turn_id, part, text)

    monkeypatch.setattr(coach_service.ConversationService, "_seal", as_before)
    headers = await _athlete(client)
    raised = await _send(client, headers, "my chest hurts")
    assert raised["flag"]["safety_category"] == "emergency"
    assert (await _release(client, headers, raised["turn_id"])).json() == {"flag": None}
    assert (await _release(client, headers, raised["turn_id"])).json() == {"flag": None}
    assert (await _send(client, headers, "can I run?"))["escalated"] is False


async def test_a_red_flag_whose_answer_was_lost_counts_and_can_be_released(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    raised = await _send(client, headers, "my chest hurts, my ankle is swollen")
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE coach_turns SET agent = NULL, replied_at = NULL, reply_sealed = NULL")
        )
    assert (await _send(client, headers, "can I run?"))["escalated"] is True
    left = (await _release(client, headers, raised["turn_id"])).json()["flag"]
    assert left == {"turn_id": raised["turn_id"], "safety_category": "injury", "also": []}
    assert (await _release(client, headers, raised["turn_id"], "injury")).json() == {"flag": None}
    assert (await _send(client, headers, "can I run?"))["escalated"] is False


async def test_clearing_the_conversation_ends_a_flag(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await _send(client, headers, "my chest hurts")
    await client.delete(CONVERSATION, headers=headers)
    assert (await _send(client, headers, "can I run?"))["escalated"] is False


async def test_no_transaction_is_open_while_the_model_works(
    app: FastAPI, client: httpx.AsyncClient, llm_provider: EchoLLM, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await _athlete(client)
    database: Database = app.state.db
    seen: list[list[str]] = []

    async def complete(request: LLMRequest) -> LLMResponse:
        async with database.engine.connect() as conn:
            rows = await conn.execute(
                text(
                    "SELECT state FROM pg_stat_activity WHERE datname = current_database() "
                    "AND pid <> pg_backend_pid() AND state <> 'idle'"
                )
            )
            seen.append([row[0] for row in rows])
        if len(seen) == 1:
            return LLMResponse(tool_calls=(ToolCall("c1", "get_profile_summary", {}),))
        return answer("ok")

    monkeypatch.setattr(llm_provider, "complete", complete)
    reply = await _send(client, headers, "hello")
    assert reply["tools_used"] == ["get_profile_summary"]
    assert seen == [[], []]


async def test_an_account_deleted_while_the_model_answers_leaves_no_trace(
    app: FastAPI, client: httpx.AsyncClient, llm_provider: EchoLLM
) -> None:
    headers = await _athlete(client)
    llm_provider.gate = asyncio.Event()
    sending = asyncio.create_task(_send(client, headers, "hello"))
    await llm_provider.asked(1)
    gone = await client.post(
        "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert gone.status_code == 204
    llm_provider.gate.set()
    assert (await sending)["turn_id"] is None
    async with app.state.db.engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM coach_turns"))).scalar_one() == 0


async def test_paging_skips_exchanges_that_do_not_decrypt(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    for i in range(6):
        await _send(client, headers, f"question {i}")
    async with app.state.db.engine.begin() as conn:
        await conn.execute(
            text("UPDATE coach_turns SET message_sealed = '\\x00' WHERE position BETWEEN 3 AND 6")
        )
    page = await _page(client, headers, limit=1)
    assert ([t["message"] for t in page["turns"]], page["has_more"]) == (["question 1"], True)
    rest = await _page(client, headers, limit=1, before=page["turns"][0]["id"])
    assert ([t["message"] for t in rest["turns"]], rest["has_more"]) == (["question 0"], False)


async def test_texts_are_encrypted_in_the_database_and_never_logged(
    app: FastAPI,
    client: httpx.AsyncClient,
    llm_provider: EchoLLM,
    caplog: pytest.LogCaptureFixture,
) -> None:
    headers = await _athlete(client)
    caplog.set_level(logging.DEBUG)
    await _send(client, headers, "Marzipan and my knee")
    llm_provider.down = True
    await _send(client, headers, "Marzipan again")
    await _send(client, headers, "Marzipan and my chest hurts")
    logged = " ".join(json.dumps(r.__dict__, default=str) for r in caplog.records)
    assert "coach_reply" in logged
    assert "Marzipan" not in logged

    database: Database = app.state.db
    async with database.engine.begin() as conn:
        rows = (await conn.execute(text("SELECT * FROM coach_turns"))).all()
        assert len(rows) == 3
        assert "Marzipan" not in repr(rows)
        assert "emergency" not in repr(rows)  # nor that the Safety Guard stepped in
        # A text moved to another exchange does not open: left out and logged, nothing breaks.
        await conn.execute(
            text(
                "UPDATE coach_turns SET message_sealed = (SELECT message_sealed FROM coach_turns "
                "WHERE position = 2) WHERE position = 1"
            )
        )
    assert await _messages(client, headers) == ["Marzipan again", "Marzipan and my chest hurts"]
    assert "coach_turn_unreadable" in caplog.text
    exported = await client.get("/api/v1/privacy/export", headers=headers)
    assert len(exported.json()["coach"]) == 2


async def test_export_and_account_deletion_cover_the_conversation(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    ana = await _athlete(client, "ana@example.com")
    ben = await _athlete(client, "ben@example.com")
    await _send(client, ana, "Колку протеини ми треба?")
    await _send(client, ana, "my chest hurts")
    await _send(client, ben, "Ben's question")
    await _withdraw(client, ana, "ai_coach")

    exported = (await client.get("/api/v1/privacy/export", headers=ana)).json()["coach"]
    assert exported == (await _page(client, ana))["turns"]
    assert [t["language"] for t in exported] == ["mk", "en"]
    archive = await client.get("/api/v1/privacy/export.zip", headers=ana)
    with zipfile.ZipFile(io.BytesIO(archive.content)) as unpacked:
        assert json.loads(unpacked.read("data.json"))["coach"] == exported

    deleted = await client.post(
        "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=ana
    )
    assert deleted.status_code == 204
    database: Database = app.state.db
    async with database.engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM coach_turns"))).scalar_one() == 1
    assert await _messages(client, ben) == ["Ben's question"]


async def test_the_send_contract_of_older_apps_still_works(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    reply = await _send(client, headers, "hello")
    assert {"reply", "agent", "tools_used", "escalated", "safety_category", "degraded"} <= set(
        reply
    )
