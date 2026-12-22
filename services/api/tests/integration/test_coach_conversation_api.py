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
from buddy_coach.coach.llm import LLMError, LLMProvider, LLMRequest, LLMResponse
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
        self.gate: asyncio.Event | None = None

    async def complete(self, request: LLMRequest) -> LLMResponse:
        self.requests.append(request)
        self._arrived.put_nowait(None)
        if self.gate is not None:
            await self.gate.wait()
        if self.down:
            raise LLMError("down")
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
    assert gone == {"turns": [], "has_more": False}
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
