"""Copying a meal to another day, and requests to add food that are sent twice (ADR-0028).

Frozen clock: 2026-11-18 23:30 UTC (19 Nov in Zurich).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select, text, update

from buddy_coach.core.deps import get_clock
from buddy_coach.meals.models import MealEntry
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, agree, register_and_login

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)
TODAY, YESTERDAY = "2026-11-19", "2026-11-18"
URL = "/api/v1/meals/entries"
COPIES = "/api/v1/meals/copies"
OATS = {
    "meal": "breakfast",
    "name": "Oats",
    "grams": 80,
    "kcal": 300,
    "protein_g": 10.4,
    "carbs_g": 47.2,
    "fat_g": 5.6,
}
SKYR = {
    **OATS,
    "name": "Skyr",
    "grams": 150,
    "kcal": 95.4,
    "source": "open_food_facts",
    "barcode": "7613404147010",
}
VALUES = ("meal", "name", "grams", "kcal", "protein_g", "carbs_g", "fat_g", "source", "barcode")
Headers = dict[str, str]
Breakfast = tuple[Headers, list[dict[str, Any]]]


@pytest.fixture(autouse=True)
def frozen_clock(app: FastAPI) -> Iterator[None]:
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    yield
    app.dependency_overrides.pop(get_clock, None)


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> Headers:
    headers = await register_and_login(client, email)
    saved = await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    assert saved.status_code == 200
    return headers


async def _add(client: httpx.AsyncClient, headers: Headers, **food: Any) -> dict[str, Any]:
    response = await client.post(URL, json={"day": YESTERDAY, **OATS, **food}, headers=headers)
    assert response.status_code == 201, response.text
    entry: dict[str, Any] = response.json()
    return entry


async def _breakfast(client: httpx.AsyncClient, headers: Headers) -> list[dict[str, Any]]:
    """Yesterday's breakfast, beside a lunch that no test copies."""
    foods = [await _add(client, headers), await _add(client, headers, **SKYR)]
    await _add(client, headers, name="Soup", meal="lunch")
    return foods


def _body(entries: list[dict[str, Any]], **fields: Any) -> dict[str, Any]:
    return {"id": str(uuid4()), "entries": [e["id"] for e in entries], **fields}


async def _day(client: httpx.AsyncClient, headers: Headers, day: str) -> list[dict[str, Any]]:
    response = await client.get(URL, params={"day": day}, headers=headers)
    entries: list[dict[str, Any]] = response.json()["entries"]
    return entries


def _values(entries: list[dict[str, Any]]) -> list[tuple[Any, ...]]:
    return [tuple(e[key] for key in VALUES) for e in entries]


@asynccontextmanager
async def _held_until_both_wait(
    app: FastAPI, client: httpx.AsyncClient, headers: Headers, count: int = 2
) -> AsyncIterator[None]:
    """Requests started inside meet at the lock on adding food: leaving waits until ``count``
    of them stand there, then lets them go. Nothing depends on how fast they are."""
    user = UUID((await client.get("/api/v1/users/me", headers=headers)).json()["id"])
    async with app.state.db.engine.connect() as holder, app.state.db.engine.connect() as watcher:
        await holder.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"meals_entries:{user}"},
        )
        yield
        async with asyncio.timeout(30):
            waiting = text(
                "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted "
                "AND database = (SELECT oid FROM pg_database WHERE datname = current_database())"
            )
            while (await watcher.execute(waiting)).scalar_one() < count:
                await watcher.rollback()
                await asyncio.sleep(0.01)
        await holder.rollback()


@pytest.fixture
async def breakfast(client: httpx.AsyncClient) -> Breakfast:
    headers = await _athlete(client)
    return headers, await _breakfast(client, headers)


async def test_a_meal_is_copied_with_its_stored_values(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    # Values in the request count for nothing: only the entries are named.
    body = _body(foods, day=TODAY, only_if_empty=True, kcal=1, name="Other")
    response = await client.post(COPIES, json=body, headers=headers)
    assert response.status_code == 201, response.text
    copies = response.json()
    assert _values(copies) == _values(foods)
    assert not {e["id"] for e in copies} & {e["id"] for e in foods}
    assert {e["day"] for e in copies} == {TODAY}
    assert await _day(client, headers, TODAY) == copies  # in the same order, and no lunch
    assert len(await _day(client, headers, YESTERDAY)) == 3

    # Corrected as before: a food of a database by its grams only.
    skyr = f"{URL}/{copies[1]['id']}"
    assert (await client.patch(skyr, json={"kcal": 1}, headers=headers)).status_code == 422
    half = (await client.patch(skyr, json={"grams": 75}, headers=headers)).json()
    assert half["kcal"] == 47.7
    renamed = await client.patch(
        f"{URL}/{copies[0]['id']}", json={"name": "Oat flakes"}, headers=headers
    )
    assert renamed.status_code == 200
    assert _values(await _day(client, headers, YESTERDAY))[:2] == _values(foods)


async def test_a_copy_goes_to_today_unless_a_day_is_given(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    today = (await client.post(COPIES, json=_body(foods), headers=headers)).json()
    assert {e["day"] for e in today} == {TODAY}
    assert datetime.fromisoformat(today[0]["eaten_at"]) == NOW
    earlier = (
        await client.post(COPIES, json=_body(foods, day="2026-11-17"), headers=headers)
    ).json()
    assert datetime.fromisoformat(earlier[0]["eaten_at"]) == datetime(2026, 11, 17, 11, tzinfo=UTC)
    stored = await _day(client, headers, "2026-11-17")
    assert [e["id"] for e in stored] == [e["id"] for e in earlier]


async def test_the_same_request_again_adds_nothing_and_answers_the_same(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    body = _body(foods, only_if_empty=True)
    first = await client.post(COPIES, json=body, headers=headers)
    again = await client.post(COPIES, json=body, headers=headers)
    assert (again.status_code, again.json()) == (first.status_code, first.json())
    # Also when the meal it was copied from is gone by then.
    for food in foods:
        await client.delete(f"{URL}/{food['id']}", headers=headers)
    assert (await client.post(COPIES, json=body, headers=headers)).json() == first.json()
    assert await _day(client, headers, TODAY) == first.json()


async def test_the_same_copy_sent_twice_at_once_is_stored_once(
    app: FastAPI, client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    body = _body(foods)
    async with _held_until_both_wait(app, client, headers):
        sending = [
            asyncio.create_task(client.post(COPIES, json=body, headers=headers)) for _ in range(2)
        ]
    first, second = await asyncio.gather(*sending)
    assert (first.status_code, second.status_code) == (201, 201)
    assert first.json() == second.json() == await _day(client, headers, TODAY)


@pytest.mark.parametrize(
    ("only_if_empty", "reason"), [(True, "meal_not_empty"), (False, "foods_already_there")]
)
async def test_two_tabs_copying_the_same_meal_log_it_once(
    app: FastAPI,
    client: httpx.AsyncClient,
    breakfast: Breakfast,
    only_if_empty: bool,
    reason: str,
) -> None:
    headers, foods = breakfast
    async with _held_until_both_wait(app, client, headers):
        sending = [
            asyncio.create_task(
                client.post(COPIES, json=_body(foods, only_if_empty=only_if_empty), headers=headers)
            )
            for _ in range(2)
        ]
    done = sorted(await asyncio.gather(*sending), key=lambda r: r.status_code)
    assert [r.status_code for r in done] == [201, 422]
    assert done[1].json()["reason"] == reason
    assert await _day(client, headers, TODAY) == done[0].json()


async def test_an_empty_meal_is_filled_only_while_it_is_empty(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    await _add(client, headers, name="Pasta", meal="lunch", day=TODAY)  # another meal
    coffee = await _add(client, headers, name="Coffee", day=TODAY)
    refused = await client.post(COPIES, json=_body(foods, only_if_empty=True), headers=headers)
    assert (refused.status_code, refused.json()["reason"]) == (422, "meal_not_empty")
    # "Copy to today" adds to what is there.
    assert (await client.post(COPIES, json=_body(foods), headers=headers)).status_code == 201
    names = [e["name"] for e in await _day(client, headers, TODAY) if e["meal"] == "breakfast"]
    assert sorted(names) == ["Coffee", "Oats", "Skyr"]
    await client.delete(f"{URL}/{coffee['id']}", headers=headers)


async def test_a_meal_of_someone_else_is_never_copied(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    other = await _athlete(client, "other@example.com")
    mine = await _add(client, other)
    for entries in (foods, [mine, foods[0]]):
        response = await client.post(COPIES, json=_body(entries), headers=other)
        assert response.status_code == 404
        assert "Oats" not in response.text
    assert await _day(client, other, TODAY) == []

    # The same id of two people is two requests.
    body = _body(foods)
    first = (await client.post(COPIES, json=body, headers=headers)).json()
    second = await client.post(COPIES, json={**_body([mine]), "id": body["id"]}, headers=other)
    assert second.status_code == 201
    assert not {e["id"] for e in first} & {e["id"] for e in second.json()}


async def test_nothing_is_copied_when_one_food_cannot_be(
    app: FastAPI, client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    lunch = (await _day(client, headers, YESTERDAY))[2]
    earlier = await _add(client, headers, day="2026-11-17")
    for entries in ([*foods, lunch], [*foods, earlier]):  # not one meal of one day
        refused = await client.post(COPIES, json=_body(entries), headers=headers)
        assert (refused.status_code, refused.json()["code"]) == (422, "validation_failed")

    # A stored value that is not plausible (none can be added; written past the rules here).
    async with app.state.db.engine.begin() as connection:
        await connection.execute(
            update(MealEntry).where(MealEntry.id == UUID(foods[1]["id"])).values(kcal=9000)
        )
    refused = await client.post(COPIES, json=_body(foods), headers=headers)
    assert (refused.status_code, refused.json()["reason"]) == (422, "energy_over_portion")

    await client.delete(f"{URL}/{foods[1]['id']}", headers=headers)
    assert (await client.post(COPIES, json=_body(foods), headers=headers)).status_code == 404
    assert await _day(client, headers, TODAY) == []


async def test_the_day_of_a_copy_is_bounded_like_that_of_a_new_food(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    for day, reason in (("2026-11-20", "food_in_future"), ("2025-11-18", "food_too_old")):
        refused = await client.post(COPIES, json=_body(foods, day=day), headers=headers)
        assert (refused.status_code, refused.json()["reason"]) == (422, reason)
    oldest = await client.post(COPIES, json=_body(foods, day="2025-11-19"), headers=headers)
    assert oldest.status_code == 201


async def test_the_size_of_a_request_is_bounded(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    foods = [await _add(client, headers, name=f"Food {n}") for n in range(51)]
    for entries in ([], foods):
        assert (await client.post(COPIES, json=_body(entries), headers=headers)).status_code == 422
        ids = {"id": [e["id"] for e in entries]}
        assert (await client.delete(URL, params=ids, headers=headers)).status_code == 422
    copied = await client.post(COPIES, json=_body(foods[:50]), headers=headers)
    assert (copied.status_code, len(copied.json())) == (201, 50)
    undone = await client.delete(
        URL, params={"id": [e["id"] for e in copied.json()]}, headers=headers
    )
    assert undone.status_code == 204
    assert await _day(client, headers, TODAY) == []


async def test_undo_removes_exactly_what_was_added(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    other = await _athlete(client, "other@example.com")
    coffee = await _add(client, headers, name="Coffee", day=TODAY)
    copies = (await client.post(COPIES, json=_body(foods), headers=headers)).json()
    ids = {"id": [e["id"] for e in copies]}

    # Somebody else's are passed over and stay.
    assert (await client.delete(URL, params=ids, headers=other)).status_code == 204
    assert len(await _day(client, headers, TODAY)) == 3

    await client.delete(f"{URL}/{copies[0]['id']}", headers=headers)  # one is gone already
    for _ in range(2):  # the answer lost, sent again
        assert (await client.delete(URL, params=ids, headers=headers)).status_code == 204
    assert await _day(client, headers, TODAY) == [coffee]
    assert len(await _day(client, headers, YESTERDAY)) == 3
    # And it can be copied anew.
    assert (await client.post(COPIES, json=_body(foods), headers=headers)).status_code == 201


async def test_copying_and_undoing_need_the_health_data_consent(
    client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, foods = breakfast
    consent = "/api/v1/privacy/consents/health_data"
    await client.put(consent, json={"granted": False}, headers=headers)
    ids = {"id": [e["id"] for e in foods]}
    for refused in (
        await client.post(COPIES, json=_body(foods), headers=headers),
        await client.delete(URL, params=ids, headers=headers),
    ):
        assert (refused.status_code, refused.json()["code"]) == (403, "consent_required")
    await client.put(consent, json=agree("health_data"), headers=headers)
    assert await _day(client, headers, TODAY) == []
    assert len(await _day(client, headers, YESTERDAY)) == 3


async def test_a_food_sent_twice_under_one_id_is_added_once(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    headers = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    request = {**OATS, "id": str(uuid4())}
    async with _held_until_both_wait(app, client, headers):
        sending = [
            asyncio.create_task(client.post(URL, json=request, headers=headers)) for _ in range(2)
        ]
    first, second = await asyncio.gather(*sending)
    assert (first.status_code, second.status_code) == (201, 201)
    assert [first.json()] == [second.json()] == await _day(client, headers, TODAY)

    # Corrected meanwhile: the correction stays.
    url = f"{URL}/{first.json()['id']}"
    edited = (await client.patch(url, json={"grams": 40}, headers=headers)).json()
    assert (await client.post(URL, json=request, headers=headers)).json() == edited

    # Another person's request under the same id is its own.
    theirs = (await client.post(URL, json=request, headers=other)).json()
    assert theirs["id"] != first.json()["id"]
    assert await _day(client, headers, TODAY) == [edited]


async def test_an_app_that_sends_no_id_adds_every_time(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    for _ in range(2):
        assert (await client.post(URL, json=OATS, headers=headers)).status_code == 201
    assert len(await _day(client, headers, TODAY)) == 2


async def test_deleting_the_account_waits_for_food_being_added(
    app: FastAPI, client: httpx.AsyncClient, breakfast: Breakfast
) -> None:
    headers, _ = breakfast
    async with _held_until_both_wait(app, client, headers, count=1):
        deleting = asyncio.create_task(
            client.post(
                "/api/v1/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
            )
        )
    assert (await deleting).status_code == 204
    async with app.state.db.engine.connect() as connection:
        assert (await connection.execute(select(MealEntry.id))).all() == []
