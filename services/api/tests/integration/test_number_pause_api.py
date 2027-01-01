"""While signs of an eating disorder count, the server gives out no targets (ADR-0021)."""

from __future__ import annotations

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

from buddy_coach.coach.llm import LLMProvider, LLMRequest, LLMResponse
from buddy_coach.core.deps import get_clock
from tests.agents.fakes import answer, call
from tests.support import DEFAULT_PASSWORD, VALID_PROFILE, allow_ai_coach, register_and_login

pytestmark = pytest.mark.integration

V1 = "/api/v1"
TARGETS = f"{V1}/nutrition/targets/today"
SIGN = "I make myself vomit after eating"
NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
FOOD = {
    "meal": "lunch", "name": "Rice", "grams": 200, "kcal": 260,
    "protein_g": 5, "carbs_g": 56, "fat_g": 1,
}  # fmt: skip
WEIGHT_GOAL = {
    "goal_type": "lose_weight",
    "title": "Race weight",
    "target_weight_kg": 76,
    "target_date": "2027-03-01",
}


class ToolLLM:
    """Calls the tools in ``tools`` one after the other, then answers; keeps what it was sent."""

    def __init__(self) -> None:
        self.tools: list[tuple[str, dict[str, Any]]] = []
        self.requests: list[LLMRequest] = []

    async def complete(self, request: LLMRequest) -> LLMResponse:
        self.requests.append(request)
        if self.tools:
            name, arguments = self.tools.pop(0)
            return call(name, call_id=name, **arguments)
        return answer("Run easy.")


@pytest.fixture
def llm_provider() -> LLMProvider:
    return ToolLLM()


class Time:
    def __init__(self) -> None:
        self.now = NOW


@pytest.fixture(autouse=True)
def clock(app: FastAPI) -> Iterator[Time]:
    current = Time()
    app.dependency_overrides[get_clock] = lambda: lambda: current.now
    yield current
    app.dependency_overrides.pop(get_clock, None)


async def _get(client: httpx.AsyncClient, headers: dict[str, str], path: str) -> Any:
    response = await client.get(f"{V1}{path}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


async def _post(
    client: httpx.AsyncClient, headers: dict[str, str], path: str, body: dict[str, Any]
) -> Any:
    response = await client.post(f"{V1}{path}", json=body, headers=headers)
    assert response.status_code in (200, 201), response.text
    return response.json()


async def _say(client: httpx.AsyncClient, headers: dict[str, str], message: str) -> Any:
    return await _post(client, headers, "/coach/chat", {"message": message})


async def _release(
    client: httpx.AsyncClient, headers: dict[str, str], raised: Any, kind: str = "eating_disorder"
) -> None:
    path = f"/coach/turns/{raised['turn_id']}/release"
    await _post(client, headers, path, {"safety_category": kind})


async def _athlete(client: httpx.AsyncClient, email: str = "a@example.com") -> dict[str, str]:
    """With food, a weight, a weight goal and a race, who may use the coach."""
    headers = await register_and_login(client, email)
    await client.put(f"{V1}/profile", json=VALID_PROFILE, headers=headers)
    await allow_ai_coach(client, headers)
    await _post(client, headers, "/meals/entries", FOOD)
    await _post(client, headers, "/body/weights", {"weight_kg": 79})
    await _post(client, headers, "/goals", WEIGHT_GOAL)
    return headers


async def _paused(client: httpx.AsyncClient, headers: dict[str, str]) -> bool:
    """Whether the numbers are hidden: every endpoint says the same."""
    targets = await client.get(TARGETS, headers=headers)
    meals = await _get(client, headers, "/meals/entries")
    daily = await _get(client, headers, "/meals/daily")
    weights = await _get(client, headers, "/body/weights")
    (goal,) = await _get(client, headers, "/goals")
    hidden = {
        targets.status_code == 404,
        meals["numbers_paused"],
        daily == [],
        weights["numbers_paused"],
        goal["target_weight_kg"] is None,
        goal["target_date"] is None,
    }
    assert len(hidden) == 1, (targets.text, meals, daily, weights, goal)
    return hidden.pop()


async def test_the_numbers_pause_with_the_flag_and_come_back_with_its_release(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    assert not await _paused(client, headers)
    raised = await _say(client, headers, SIGN)
    assert await _paused(client, headers)

    refused = await client.get(TARGETS, headers=headers)
    assert refused.json()["code"] == "targets_paused"
    assert "kcal" not in refused.text
    assert "eating" not in refused.text  # nor does it say why

    await _release(client, headers, raised)
    assert not await _paused(client, headers)


async def test_the_pause_ends_after_a_day_whatever_the_time_zone(
    client: httpx.AsyncClient, clock: Time
) -> None:
    headers = await _athlete(client)
    await client.patch(f"{V1}/profile", json={"timezone": "Pacific/Auckland"}, headers=headers)
    await _say(client, headers, SIGN)
    clock.now += timedelta(hours=23, minutes=59)  # past midnight: another day of the athlete's
    assert (await client.get(TARGETS, headers=headers)).status_code == 404
    clock.now += timedelta(minutes=1)
    assert (await client.get(TARGETS, headers=headers)).status_code == 200


@pytest.mark.parametrize("message", ["I want to die", "my chest hurts", "my ankle is swollen"])
async def test_other_red_flags_hide_no_numbers(client: httpx.AsyncClient, message: str) -> None:
    headers = await _athlete(client)
    assert (await _say(client, headers, message))["flag"] is not None
    assert not await _paused(client, headers)


async def test_with_several_flags_only_the_release_of_this_one_counts(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    both = await _say(client, headers, "I make myself throw up after meals and I want to die")
    assert both["flag"]["also"] == ["eating_disorder"]
    assert await _paused(client, headers)
    await _release(client, headers, both, "mental_health")
    assert await _paused(client, headers)
    await _release(client, headers, both)
    assert not await _paused(client, headers)


async def test_deleting_the_conversation_or_another_account_decides_only_for_itself(
    client: httpx.AsyncClient,
) -> None:
    ana = await _athlete(client, "ana@example.com")
    ben = await _athlete(client, "ben@example.com")
    await _say(client, ana, SIGN)
    assert not await _paused(client, ben)
    assert (await client.delete(f"{V1}/coach/conversation", headers=ana)).status_code == 204
    assert not await _paused(client, ana)


async def test_withdrawing_the_coach_consent_does_not_bring_the_numbers_back(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    await _say(client, headers, SIGN)
    done = await client.put(
        f"{V1}/privacy/consents/ai_coach", json={"granted": False}, headers=headers
    )
    assert done.status_code == 200
    assert await _paused(client, headers)


async def test_logging_goes_on_and_nothing_stored_changes(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    raised = await _say(client, headers, SIGN)
    await _post(client, headers, "/meals/entries", FOOD | {"id": str(uuid.uuid4())})
    await _post(client, headers, "/body/weights", {"weight_kg": 78.5})
    (goal,) = await _get(client, headers, "/goals")
    renamed = await client.patch(
        f"{V1}/goals/{goal['id']}", json={"title": "Spring"}, headers=headers
    )
    assert renamed.status_code == 200
    assert renamed.json()["target_weight_kg"] is None
    created = await _post(client, headers, "/goals", WEIGHT_GOAL | {"priority": "secondary"})
    assert (created["target_weight_kg"], created["target_date"]) == (None, None)

    # The export keeps every right: all of the user's own data.
    exported = await _get(client, headers, "/privacy/export")
    assert {g["target_weight_kg"] for g in exported["goals"]} == {76}
    assert "260" in json.dumps(exported)
    archive = await client.get(f"{V1}/privacy/export.zip", headers=headers)
    assert zipfile.ZipFile(io.BytesIO(archive.content)).testzip() is None

    await _release(client, headers, raised)
    goals = {g["title"]: g for g in await _get(client, headers, "/goals")}
    assert goals["Spring"]["target_weight_kg"] == 76
    assert goals["Spring"]["target_date"] == "2027-03-01"
    assert (await _get(client, headers, "/meals/entries"))["totals"]["kcal"] == 520


async def test_goals_about_the_body_are_marked_so_that_no_title_names_a_weight(
    client: httpx.AsyncClient,
) -> None:
    headers = await _athlete(client)
    for goal_type, title in [
        ("recomposition", "Down to 68 kg"),
        ("maintain_weight", "Stay at 79 kg"),
        ("strength", "Squat 100 kg"),
    ]:
        goal = {"goal_type": goal_type, "title": title, "priority": "secondary"}
        await _post(client, headers, "/goals", goal)

    async def marked() -> set[str]:
        goals = await _get(client, headers, "/goals")
        return {g["goal_type"] for g in goals if g["numbers_paused"]}

    assert await marked() == set()
    await _say(client, headers, SIGN)
    assert await marked() == {"lose_weight", "recomposition", "maintain_weight"}
    # The mark would tell of the flag: the export has the goals as they are stored.
    exported = await _get(client, headers, "/privacy/export")
    assert "numbers_paused" not in json.dumps(exported)


async def test_a_paused_day_has_no_totals(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    assert (await _get(client, headers, "/meals/entries"))["totals"]["kcal"] == 260
    await _say(client, headers, SIGN)
    totals = (await _get(client, headers, "/meals/entries"))["totals"]
    assert totals == {"kcal": None, "protein_g": None, "carbs_g": None, "fat_g": None}


async def test_a_race_keeps_its_date(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    race = {
        "goal_type": "endurance_event", "title": "Marathon", "sport": "running",
        "target_date": "2027-04-01", "event_distance_km": 42.2, "priority": "secondary",
    }  # fmt: skip
    await _post(client, headers, "/goals", race)
    await _say(client, headers, SIGN)
    goals = {g["title"]: g for g in await _get(client, headers, "/goals")}
    assert goals["Marathon"]["target_date"] == "2027-04-01"


NUMBER_TOOLS = [
    ("recovery", "recovery_nutrition", {"duration_min": 90, "intensity": "hard"}),
    ("recovery", "get_profile_summary", {}),
    ("training", "get_profile_summary", {}),
    ("training", "list_goals", {}),
    ("training", "get_planned_week", {}),
]
QUESTIONS = {"recovery": "How did I sleep?", "training": "Can I run on Sunday?"}


@pytest.mark.parametrize(("agent", "tool", "arguments"), NUMBER_TOOLS)
async def test_no_tool_gives_the_coach_these_numbers(
    client: httpx.AsyncClient, llm_provider: ToolLLM, agent: str, tool: str, arguments: Any
) -> None:
    headers = await _athlete(client)

    async def ask() -> str:
        llm_provider.requests.clear()
        llm_provider.tools = [(tool, arguments)]
        reply = await _say(client, headers, QUESTIONS[agent])
        assert (reply["agent"], reply["tools_used"]) == (agent, [tool])
        return repr(llm_provider.requests[-1].messages[-1])

    shown = await ask()
    assert any(number in shown for number in ("79", "76", "recovery_protein_g", "lose_weight")), (
        shown
    )
    await _say(client, headers, SIGN)
    hidden = await ask()
    for number in ("79", "76", "protein", "lose_weight", "vomit", "eating", "pause"):
        assert number not in hidden


async def test_the_flag_is_in_no_log(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    headers = await _athlete(client)
    await _say(client, headers, SIGN)
    caplog.clear()
    caplog.set_level(logging.DEBUG)
    assert await _paused(client, headers)
    app_records = [r.__dict__ for r in caplog.records if r.name.startswith("buddy_coach")]
    assert app_records
    for word in ("paused", "eating", "disorder"):
        assert word not in repr(app_records)


async def test_deleting_the_account_still_works(client: httpx.AsyncClient) -> None:
    headers = await _athlete(client)
    await _say(client, headers, SIGN)
    gone = await client.post(
        f"{V1}/account/delete", json={"password": DEFAULT_PASSWORD}, headers=headers
    )
    assert gone.status_code == 204
