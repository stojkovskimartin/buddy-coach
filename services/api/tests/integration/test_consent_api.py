"""Consent per purpose: given at sign-up, listed, changed, versioned and checked."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from buddy_coach.consent import domain
from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.core.db import Database
from buddy_coach.core.deps import get_clock
from tests.support import DEFAULT_PASSWORD, agree, mailbox, make_settings, register_and_login

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 24, 9, 0, tzinfo=UTC)
CONSENTS = "/api/v1/privacy/consents"


@pytest.fixture(autouse=True)
def frozen_clock(app: FastAPI) -> Iterator[None]:
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    yield
    app.dependency_overrides.pop(get_clock, None)


def _by_purpose(body: dict[str, object]) -> dict[str, dict[str, object]]:
    consents = body["consents"]
    assert isinstance(consents, list)
    return {c["purpose"]: c for c in consents}


@pytest.mark.parametrize("consent", [None, False, "yes", 1])
async def test_sign_up_needs_the_health_data_consent(
    client: httpx.AsyncClient, consent: object
) -> None:
    body: dict[str, object] = {"email": "new@example.com", "password": DEFAULT_PASSWORD}
    if consent is not None:
        body["health_data_consent"] = consent
    response = await client.post("/api/v1/auth/register", json=body)
    assert response.status_code == 422
    login = await client.post(
        "/api/v1/auth/login", json={"email": "new@example.com", "password": DEFAULT_PASSWORD}
    )
    assert login.status_code == 401  # no account was created


async def test_sign_up_records_the_health_data_consent(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.get(CONSENTS, headers=headers)
    assert response.status_code == 200
    body = response.json()
    consents = _by_purpose(body)
    assert list(consents) == ["health_data", "ai_coach", "food_photos_ai"]
    assert consents["health_data"] == {
        "purpose": "health_data",
        "granted": True,
        "current": True,
        "changed_at": "2026-11-24T09:00:00Z",
    }
    assert consents["ai_coach"] == {
        "purpose": "ai_coach",
        "granted": False,
        "current": False,
        "changed_at": None,
    }
    assert body["ai_recipient"] == domain.NO_RECIPIENT_DEV


async def test_ai_recipient_follows_the_configured_provider(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    app.state.settings = make_settings(
        database_url=app.state.settings.database_url,
        llm_provider="openai_compatible",
        llm_base_url="https://api.groq.com/openai/v1",
        llm_model="some-model",
    )
    body = (await client.get(CONSENTS, headers=headers)).json()
    assert body["ai_recipient"] == "api.groq.com"


async def test_ai_coach_consent_can_be_given_and_withdrawn(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)

    given = await client.put(f"{CONSENTS}/ai_coach", json=agree("ai_coach"), headers=headers)
    assert given.status_code == 200
    assert given.json() == {
        "purpose": "ai_coach",
        "granted": True,
        "current": True,
        "changed_at": "2026-11-24T09:00:00Z",
    }
    withdrawn = await client.put(f"{CONSENTS}/ai_coach", json={"granted": False}, headers=headers)
    assert withdrawn.status_code == 200
    assert withdrawn.json()["granted"] is False
    assert withdrawn.json()["current"] is False
    assert (
        _by_purpose((await client.get(CONSENTS, headers=headers)).json())["ai_coach"]["granted"]
        is False
    )


async def test_repeating_a_decision_adds_no_record(app: FastAPI, client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    for _ in range(3):
        await client.put(f"{CONSENTS}/ai_coach", json=agree("ai_coach"), headers=headers)
    await client.put(f"{CONSENTS}/health_data", json=agree("health_data"), headers=headers)
    export = (await client.get("/api/v1/privacy/export", headers=headers)).json()
    assert [(c["purpose"], c["granted"]) for c in export["consents"]] == [
        ("health_data", True),
        ("ai_coach", True),
    ]


async def test_health_data_consent_can_be_withdrawn_and_given_again(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    response = await client.put(f"{CONSENTS}/health_data", json={"granted": False}, headers=headers)
    assert response.status_code == 200
    assert (response.json()["granted"], response.json()["current"]) == (False, False)
    consents = _by_purpose((await client.get(CONSENTS, headers=headers)).json())
    assert consents["health_data"]["current"] is False

    again = await client.put(f"{CONSENTS}/health_data", json=agree("health_data"), headers=headers)
    assert again.json()["current"] is True


async def test_a_user_without_health_data_consent_can_give_it(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await register_and_login(client)
    database: Database = app.state.db
    async with database.engine.begin() as conn:  # an account from before consents existed
        await conn.execute(text("DELETE FROM consent_records"))
    missing = _by_purpose((await client.get(CONSENTS, headers=headers)).json())
    assert missing["health_data"]["current"] is False

    response = await client.put(
        f"{CONSENTS}/health_data", json=agree("health_data"), headers=headers
    )
    assert response.status_code == 200
    assert response.json()["current"] is True


async def test_a_new_version_asks_again(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await register_and_login(client)
    await client.put(f"{CONSENTS}/ai_coach", json=agree("ai_coach"), headers=headers)
    newer = domain.CURRENT_VERSIONS[ConsentPurpose.AI_COACH] + 1
    monkeypatch.setitem(domain.CURRENT_VERSIONS, ConsentPurpose.AI_COACH, newer)

    old = _by_purpose((await client.get(CONSENTS, headers=headers)).json())["ai_coach"]
    assert old["granted"] is True
    assert old["current"] is False
    coach = await client.post("/api/v1/coach/chat", json={"message": "hi"}, headers=headers)
    assert coach.status_code == 403

    again = await client.put(f"{CONSENTS}/ai_coach", json=agree("ai_coach"), headers=headers)
    assert again.json()["current"] is True


@pytest.mark.parametrize("version", [None, 0, 99])
@pytest.mark.parametrize("purpose", list(ConsentPurpose))
async def test_agreeing_to_another_text_than_the_current_one_records_nothing(
    client: httpx.AsyncClient, purpose: ConsentPurpose, version: int | None
) -> None:
    headers = await register_and_login(client)
    withdrawn = await client.put(f"{CONSENTS}/{purpose}", json={"granted": False}, headers=headers)
    assert withdrawn.status_code == 200  # withdrawing needs no version
    before = (await client.get("/api/v1/privacy/export", headers=headers)).json()["consents"]

    body = {"granted": True} | ({} if version is None else {"version": version})
    response = await client.put(f"{CONSENTS}/{purpose}", json=body, headers=headers)

    assert (response.status_code, response.json()["code"]) == (409, "consent_text_outdated")
    after = (await client.get("/api/v1/privacy/export", headers=headers)).json()["consents"]
    assert after == before


async def test_a_client_with_the_first_coach_text_cannot_agree_to_the_second(
    client: httpx.AsyncClient,
) -> None:
    headers = await register_and_login(client)
    old = await client.put(
        f"{CONSENTS}/ai_coach", json={"granted": True, "version": 1}, headers=headers
    )
    assert old.status_code == 409
    chat = await client.post("/api/v1/coach/chat", json={"message": "hi"}, headers=headers)
    assert (chat.status_code, chat.json()["purpose"]) == (403, "ai_coach")


@pytest.mark.parametrize("version", [None, 0, 99])
async def test_a_sign_up_with_another_health_data_text_creates_no_account(
    client: httpx.AsyncClient, version: int | None
) -> None:
    body: dict[str, object] = {
        "email": "new@example.com",
        "password": DEFAULT_PASSWORD,
        "health_data_consent": True,
    }
    if version is not None:
        body["health_data_consent_version"] = version
    response = await client.post("/api/v1/auth/register", json=body)
    assert (response.status_code, response.json()["code"]) == (409, "consent_text_outdated")
    assert mailbox(client).sent == []


async def test_consents_are_per_user(client: httpx.AsyncClient) -> None:
    a = await register_and_login(client, "a@example.com")
    b = await register_and_login(client, "b@example.com")
    await client.put(f"{CONSENTS}/ai_coach", json=agree("ai_coach"), headers=a)
    consents = _by_purpose((await client.get(CONSENTS, headers=b)).json())
    assert consents["ai_coach"]["granted"] is False


async def test_an_unknown_purpose_is_rejected(client: httpx.AsyncClient) -> None:
    headers = await register_and_login(client)
    response = await client.put(f"{CONSENTS}/marketing", json=agree("ai_coach"), headers=headers)
    assert response.status_code == 422


async def test_consents_need_a_login(client: httpx.AsyncClient) -> None:
    assert (await client.get(CONSENTS)).status_code == 401
    assert (await client.put(f"{CONSENTS}/ai_coach", json=agree("ai_coach"))).status_code == 401
