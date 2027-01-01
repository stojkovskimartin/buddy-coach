from __future__ import annotations

import pytest

from buddy_coach.coach.builtin_tools import build_default_registry
from buddy_coach.coach.contracts import CONTRACTS, AgentContract, AgentName, system_prompt
from buddy_coach.coach.tools import Tool, ToolRegistry
from tests.agents.test_agent_loop import EchoIn, _double


def test_every_contract_only_names_registered_tools() -> None:
    registry = build_default_registry()
    for contract in CONTRACTS.values():
        assert contract.allowed_tools <= registry.names(), contract.name


def test_every_agent_has_a_contract() -> None:
    assert set(CONTRACTS) == set(AgentName)


def test_duplicate_tool_registration_is_rejected() -> None:
    registry = ToolRegistry()
    registry.register(Tool("t", "d", EchoIn, _double))
    with pytest.raises(ValueError, match="already registered"):
        registry.register(Tool("t", "d", EchoIn, _double))


def test_contract_limits_must_be_positive() -> None:
    with pytest.raises(ValueError, match="positive"):
        AgentContract(name=AgentName.TRAINING, role="r", allowed_tools=frozenset(), max_steps=0)


def test_tool_specs_expose_json_schema() -> None:
    spec = build_default_registry().specs_for(CONTRACTS[AgentName.RECOVERY])
    recovery = next(s for s in spec if s.name == "recovery_nutrition")
    assert set(recovery.input_schema["required"]) == {"duration_min", "intensity"}


@pytest.mark.parametrize(
    ("style", "expected"),
    [("strict", "direct"), ("data_driven", "numbers"), ("friendly", "warm"), (None, "warm")],
)
def test_system_prompt_includes_rules_and_style(style: str | None, expected: str) -> None:
    prompt = system_prompt(CONTRACTS[AgentName.NUTRITION], style)
    assert "must come from a tool result" in prompt
    assert "not a doctor" in prompt
    assert expected in prompt


def test_get_planned_week_permissions_and_limits() -> None:
    allowed = {AgentName.TRAINING, AgentName.RECOVERY}
    for name, contract in CONTRACTS.items():
        if name in allowed:
            assert "get_planned_week" in contract.allowed_tools
        else:
            assert "get_planned_week" not in contract.allowed_tools
    registry = build_default_registry()
    for name in allowed:
        no_arg = [
            s for s in registry.specs_for(CONTRACTS[name]) if not s.input_schema.get("properties")
        ]
        assert CONTRACTS[name].max_tool_calls >= len(no_arg)


@pytest.mark.parametrize("contract", CONTRACTS.values())
def test_every_agent_is_told_about_a_safe_start_and_that_allergies_are_unknown(
    contract: AgentContract,
) -> None:
    usual = system_prompt(contract, None)
    assert "You do not know the user's allergies" in usual
    assert "safe start" not in usual
    assert "nothing hard, no strength training" in system_prompt(contract, None, safe_start=True)


def test_every_tool_with_food_numbers_is_marked() -> None:
    """These are unavailable while the app hides food numbers; the profile and the goals leave
    the weights out themselves. A new tool belongs in one of the two lists."""
    tools = build_default_registry()._tools.values()
    assert {tool.name for tool in tools if tool.food_numbers} == {
        "get_today_targets",
        "get_food_today",
        "get_food_last_days",
        "get_weight_trend",
        "session_fuelling",
        "recovery_nutrition",
    }
    assert {tool.name for tool in tools if not tool.food_numbers} == {
        "get_profile_summary",
        "list_goals",
        "get_planned_week",
        "get_training_load",
        "get_today_readiness",
        "calculate_session_load",
        "check_weekly_ramp",
        "supplement_guidance",
        "micronutrient_reference",
    }
