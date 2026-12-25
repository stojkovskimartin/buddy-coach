"""Food diary with a frozen clock: 2026-11-18 23:30 UTC (19 Nov in Zurich)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from buddy_coach.core.deps import get_clock
from tests.support import VALID_PROFILE, register_and_login

pytestmark = pytest.mark.integration

NOW = datetime(2026, 11, 18, 23, 30, tzinfo=UTC)
URL = "/api/v1/meals/entries"


@pytest.fixture(autouse=True)
def frozen_clock(app: FastAPI) -> Iterator[None]:
    app.dependency_overrides[get_clock] = lambda: lambda: NOW
    yield
    app.dependency_overrides.pop(get_clock, None)


async def _athlete(client: httpx.AsyncClient, email: str = "athlete@example.com") -> dict[str, str]:
    headers = await register_and_login(client, email)
    assert (
        await client.put("/api/v1/profile", json=VALID_PROFILE, headers=headers)
    ).status_code == 200
    return headers


def _food(**fields: Any) -> dict[str, Any]:
    return {
        "meal": "breakfast",
        "name": "  Oat flakes ",
        "grams": 80,
        "kcal": 300,
        "protein_g": 10.4,
        "carbs_g": 47.2,
        "fat_g": 5.6,
        **fields,
    }


async def test_entries_land_on_the_athletes_day_with_totals(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    created = await client.post(URL, json=_food(), headers=headers)
    assert created.status_code == 201
    entry = created.json()
    assert (entry["name"], entry["day"], entry["source"]) == ("Oat flakes", "2026-11-19", "manual")

    scanned = _food(
        meal="snack",
        name="Skyr",
        grams=150,
        kcal=95.4,
        protein_g=16.5,
        carbs_g=6,
        fat_g=0.3,
        source="open_food_facts",
        barcode="7613404147010",
        eaten_at="2026-11-18T23:10:00+00:00",
    )
    assert (await client.post(URL, json=scanned, headers=headers)).status_code == 201

    day = (await client.get(URL, headers=headers)).json()
    assert day["day"] == "2026-11-19"
    assert [e["name"] for e in day["entries"]] == ["Skyr", "Oat flakes"]  # in the order eaten
    assert day["totals"] == {"kcal": 395.4, "protein_g": 26.9, "carbs_g": 53.2, "fat_g": 5.9}
    yesterday = (await client.get(URL, params={"day": "2026-11-18"}, headers=headers)).json()
    assert yesterday["entries"] == []


async def test_daily_totals_for_charts(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await client.post(URL, json=_food(eaten_at="2026-11-10T07:00:00+00:00"), headers=headers)
    await client.post(URL, json=_food(), headers=headers)
    await client.post(URL, json=_food(kcal=100, protein_g=1, carbs_g=1, fat_g=1), headers=headers)
    daily = (
        await client.get("/api/v1/meals/daily", params={"from": "2026-11-01"}, headers=headers)
    ).json()
    assert [(d["day"], d["kcal"]) for d in daily] == [("2026-11-10", 300.0), ("2026-11-19", 400.0)]
    too_long = {"from": "2025-01-01", "to": "2026-11-19"}
    assert (
        await client.get("/api/v1/meals/daily", params=too_long, headers=headers)
    ).status_code == 422


async def test_entries_are_private_and_validated(client: httpx.AsyncClient) -> None:
    owner = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    entry = (await client.post(URL, json=_food(), headers=owner)).json()
    assert (await client.delete(f"{URL}/{entry['id']}", headers=other)).status_code == 404
    assert (await client.get(URL, headers=other)).json()["entries"] == []
    assert (await client.delete(f"{URL}/{entry['id']}", headers=owner)).status_code == 204
    assert (await client.get(URL, headers=owner)).json()["entries"] == []

    for bad in [
        _food(name="   "),
        _food(name="Oat\x00flakes"),
        _food(grams=0),
        _food(grams=0.09, kcal=0, protein_g=0, carbs_g=0, fat_g=0),
        _food(barcode="12ab"),
        _food(kcal=1600, grams=100),  # kJ sent as kcal
        _food(eaten_at="2026-11-19T06:00:00+00:00"),  # in the future
        _food(eaten_at="0001-01-01T00:00:00+14:00"),
        _food(eaten_at="9999-12-31T23:59:59-12:00"),
    ]:
        assert (await client.post(URL, json=bad, headers=owner)).status_code == 422, bad


async def _add(client: httpx.AsyncClient, headers: dict[str, str], **fields: Any) -> dict[str, Any]:
    response = await client.post(URL, json=_food(**fields), headers=headers)
    assert response.status_code == 201, response.text
    entry: dict[str, Any] = response.json()
    return entry


SKYR = {"name": "Skyr", "source": "open_food_facts", "barcode": "7613404147010"}


async def test_new_grams_change_the_nutrients_and_back_again(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    entry = await _add(client, headers, **SKYR)
    url = f"{URL}/{entry['id']}"

    edited = await client.patch(url, json={"grams": 120, "meal": "snack"}, headers=headers)
    assert edited.status_code == 200, edited.text
    body = edited.json()
    assert (body["grams"], body["meal"], body["name"]) == (120, "snack", "Skyr")
    assert [body[k] for k in ("kcal", "protein_g", "carbs_g", "fat_g")] == [450, 15.6, 70.8, 8.4]
    assert (body["day"], body["eaten_at"]) == (entry["day"], entry["eaten_at"])
    day = (await client.get(URL, headers=headers)).json()
    assert day["totals"]["kcal"] == 450
    assert (await client.get("/api/v1/meals/daily", headers=headers)).json()[0]["kcal"] == 450

    for grams in (1, 80):  # a tiny portion in between loses nothing
        back = (await client.patch(url, json={"grams": grams}, headers=headers)).json()
    assert [back[k] for k in ("kcal", "protein_g", "carbs_g", "fat_g")] == pytest.approx(
        [300, 10.4, 47.2, 5.6], abs=0.01
    )


async def test_a_typed_in_foods_name_and_values_can_be_corrected(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    url = f"{URL}/{(await _add(client, headers))['id']}"
    changes = {"name": " Porridge ", "grams": 160, "kcal": 250}
    body = (await client.patch(url, json=changes, headers=headers)).json()
    assert (body["name"], body["grams"], body["kcal"]) == ("Porridge", 160, 250)
    assert (body["protein_g"], body["carbs_g"], body["fat_g"]) == (20.8, 94.4, 11.2)  # follow


@pytest.mark.parametrize(
    "changes",
    [
        {},
        {"grams": None},
        {"grams": 0},
        {"grams": 0.09},
        {"grams": 5001},
        {"name": "Oat\x00flakes"},
        {"name": "  "},
        {"meal": "brunch"},
        {"kcal": 1600},  # kJ as kcal for 80 g
        {"protein_g": 60},  # macros above the portion's weight
    ],
)
async def test_an_edit_keeps_the_rules_of_adding(
    client: httpx.AsyncClient, changes: dict[str, Any]
) -> None:
    headers = await _athlete(client)
    entry = await _add(client, headers)
    response = await client.patch(f"{URL}/{entry['id']}", json=changes, headers=headers)
    assert response.status_code == 422, response.text
    assert (await client.get(URL, headers=headers)).json()["entries"] == [entry]


async def test_an_edit_cannot_pass_the_most_kcal_of_an_entry(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    oil = await _add(
        client, headers, name="Oil", grams=100, kcal=900, protein_g=0, carbs_g=0, fat_g=100
    )
    url = f"{URL}/{oil['id']}"
    assert (await client.patch(url, json={"grams": 1200}, headers=headers)).status_code == 422
    assert (await client.patch(url, json={"grams": 1100}, headers=headers)).status_code == 200


@pytest.mark.parametrize("source", ["open_food_facts", "food_table"])
async def test_values_from_a_database_are_not_typed_over(
    client: httpx.AsyncClient, source: str
) -> None:
    headers = await _athlete(client)
    entry = await _add(client, headers, source=source)
    for changes in ({"name": "Other"}, {"kcal": 10}, {"grams": 90, "fat_g": 1}):
        response = await client.patch(f"{URL}/{entry['id']}", json=changes, headers=headers)
        assert response.status_code == 422, changes
    assert (await client.get(URL, headers=headers)).json()["entries"] == [entry]


async def test_only_the_owner_edits_an_entry(client: httpx.AsyncClient) -> None:
    owner = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    entry = await _add(client, owner)
    url = f"{URL}/{entry['id']}"
    assert (await client.patch(url, json={"grams": 10}, headers=other)).status_code == 404
    assert (await client.get(URL, headers=owner)).json()["entries"] == [entry]
    await client.delete(url, headers=owner)
    assert (await client.patch(url, json={"grams": 10}, headers=owner)).status_code == 404


async def test_food_is_added_edited_and_deleted_on_an_earlier_day(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    entry = await _add(client, headers, day="2026-11-10")
    assert entry["day"] == "2026-11-10"
    assert datetime.fromisoformat(entry["eaten_at"]) == datetime(2026, 11, 10, 11, tzinfo=UTC)
    url = f"{URL}/{entry['id']}"
    edited = (await client.patch(url, json={"grams": 40}, headers=headers)).json()
    assert (edited["day"], edited["kcal"]) == ("2026-11-10", 150)
    daily = (await client.get("/api/v1/meals/daily", headers=headers)).json()
    assert [(d["day"], d["kcal"]) for d in daily] == [("2026-11-10", 150)]
    assert (await client.delete(url, headers=headers)).status_code == 204
    assert (await client.get("/api/v1/meals/daily", headers=headers)).json() == []


async def test_the_day_is_bounded_in_the_profiles_time_zone(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    # 19 Nov in Zurich, still 18 Nov in UTC.
    today = await _add(client, headers, day="2026-11-19")
    assert datetime.fromisoformat(today["eaten_at"]) == NOW
    await _add(client, headers, day="2025-11-19")  # 365 days back
    for bad in [
        {"day": "2026-11-20"},
        {"day": "2025-11-18"},
        {"eaten_at": "2025-11-18T12:00:00+00:00"},
        {"day": "2026-11-18", "eaten_at": "2026-11-18T12:00:00+00:00"},
    ]:
        response = await client.post(URL, json=_food(**bad), headers=headers)
        assert response.status_code == 422, bad


async def test_a_clock_running_ahead_at_midnight_still_means_today(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    headers = await _athlete(client)
    app.dependency_overrides[get_clock] = lambda: lambda: datetime(2026, 11, 19, 22, 59, tzinfo=UTC)
    entry = await _add(client, headers, eaten_at="2026-11-19T23:01:00+00:00")
    assert entry["day"] == "2026-11-19"


async def test_recent_foods_are_the_last_different_ones(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    other = await _athlete(client, "other@example.com")
    await _add(client, other, name="Not mine")
    await _add(client, headers, name="Too long ago", day="2026-09-01")
    for n in range(8):
        await _add(client, headers, name=f"Food {n}")
    await _add(client, headers, **SKYR)
    await _add(client, headers, name="food 7", grams=100)  # the same food again

    recent = (await client.get("/api/v1/meals/recent", headers=headers)).json()
    assert [f["name"] for f in recent] == [
        "food 7",
        "Skyr",
        *(f"Food {n}" for n in range(6, 0, -1)),
    ]
    assert (recent[0]["grams"], recent[1]["barcode"]) == (100, SKYR["barcode"])

    # The same name typed in: shown once, as it was last added.
    await _add(client, headers, name="skyr", grams=90)
    recent = (await client.get("/api/v1/meals/recent", headers=headers)).json()
    names = [f["name"].casefold() for f in recent]
    assert (names[0], names.count("skyr"), recent[0]["grams"]) == ("skyr", 1, 90)


@pytest.mark.parametrize(
    ("values", "reason"),
    [
        ({"grams": 100, "kcal": 1600}, "energy_over_portion"),
        ({"grams": 50, "kcal": 200, "protein_g": 30, "carbs_g": 30}, "macros_over_portion"),
        ({"grams": 5000, "kcal": 10001}, "energy_over_limit"),
        ({"grams": 5000, "kcal": 20, "fat_g": 9999}, "macros_over_portion"),
    ],
)
async def test_a_refused_food_names_the_rule_under_the_general_code(
    client: httpx.AsyncClient, values: dict[str, float], reason: str
) -> None:
    headers = await _athlete(client)
    food = {"meal": "lunch", "name": "Bar", "protein_g": 0, "carbs_g": 0, "fat_g": 0, **values}
    refused = await client.post(URL, json=food, headers=headers)
    # The code an installed app knows stays; one that knows the reason says it.
    assert (refused.status_code, refused.json()["code"]) == (422, "validation_failed")
    assert refused.json()["reason"] == reason


async def test_correcting_a_food_to_a_huge_portion_names_the_limit(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    entry = await _add(client, headers, name="Oil", grams=100, kcal=900)
    refused = await client.patch(f"{URL}/{entry['id']}", json={"grams": 5000}, headers=headers)
    assert (refused.status_code, refused.json()["reason"]) == (422, "energy_over_limit")


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", URL),
        ("POST", URL),
        ("DELETE", f"{URL}/00000000-0000-0000-0000-000000000000"),
        ("PATCH", f"{URL}/00000000-0000-0000-0000-000000000000"),
        ("DELETE", f"{URL}?id=00000000-0000-0000-0000-000000000000"),
        ("POST", "/api/v1/meals/copies"),
        ("GET", "/api/v1/meals/recent"),
        ("GET", "/api/v1/meals/daily"),
    ],
)
async def test_meals_need_authentication(client: httpx.AsyncClient, method: str, path: str) -> None:
    assert (await client.request(method, path, json={})).status_code == 401
