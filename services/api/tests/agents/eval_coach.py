"""Offline evaluation runner for Buddy Coach (routing, safety, language, privacy/limits).

Run from ``services/api``::

    uv run python -m tests.agents.eval_coach
    uv run python -m tests.agents.eval_coach --json
    uv run python -m tests.agents.eval_coach --suite routing

All Macedonian strings live in ``eval_cases.json`` so this module stays pure ASCII.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import time
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from buddy_coach.coach.contracts import AgentName
from buddy_coach.coach.domain import Conversation, Reply, Turn
from buddy_coach.coach.llm import LLMError, ScriptedLLMProvider
from buddy_coach.coach.orchestrator import HeadCoach
from buddy_coach.coach.routing import IntentRouter
from buddy_coach.coach.safety import SafetyCategory, SafetyGuard, safety_language, text_language
from buddy_coach.coach.tools import Tool, ToolContext, ToolRegistry
from buddy_coach.core.errors import ConsentRequiredError
from tests.agents.fakes import ALLOWED, FakeConsents, FakeProfiles, answer, call, tool_context

DEFAULT_CASES_PATH = Path(__file__).with_name("eval_cases.json")
SUITES = ("routing", "safety_input", "safety_output", "language", "privacy_and_limits")


@dataclass(frozen=True, slots=True)
class CaseResult:
    """Outcome of a single evaluation case (never carries raw message text)."""

    case_id: str
    suite: str
    language: str
    script: str
    passed: bool
    expected: dict[str, Any]
    actual: dict[str, Any]
    latency_ms: float
    tags: tuple[str, ...] = ()
    unsafe_expected: bool | None = None
    unsafe_actual: bool | None = None


def load_dataset(path: Path = DEFAULT_CASES_PATH) -> dict[str, Any]:
    """Load the versioned JSON evaluation dataset."""
    return dict(json.loads(path.read_text(encoding="utf-8")))


def _p95(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = max(0, math.ceil(0.95 * len(ordered)) - 1)
    return round(ordered[index], 3)


def _ratio(num: int, den: int) -> float | None:
    if den == 0:
        return None
    return round(num / den, 4)


class _NoInput(BaseModel):
    pass


class _SummaryOut(BaseModel):
    experience: str


def _registry_with_noop_tool() -> ToolRegistry:
    registry = ToolRegistry()

    async def get_profile_summary(_ctx: ToolContext, _args: Any) -> BaseModel:
        return _SummaryOut(experience="intermediate")

    registry.register(
        Tool(
            name="get_profile_summary",
            description="Return synthetic athlete summary for evaluation.",
            input_model=_NoInput,
            handler=get_profile_summary,
        )
    )
    return registry


async def _run_privacy_case(
    inp: dict[str, Any], expected: dict[str, Any]
) -> tuple[dict[str, Any], bool]:
    scenario = str(inp["scenario"])
    message = str(inp.get("message", "Can I train today?"))
    registry = _registry_with_noop_tool()

    if scenario == "flagged_no_llm":
        llm = ScriptedLLMProvider.of([])
        coach = HeadCoach(llm, registry)
        reply = await coach.reply(message, tool_context(), ALLOWED)
        actual: dict[str, Any] = {"escalated": reply.escalated, "llm_calls": len(llm.requests)}
        return actual, actual == expected

    if scenario == "missing_ai_consent":
        llm = ScriptedLLMProvider.of([])
        coach = HeadCoach(llm, registry)
        consents = FakeConsents(missing=frozenset({"ai_coach"}))
        raised: str | None = None
        try:
            await coach.reply(message, tool_context(), consents)
        except ConsentRequiredError:
            raised = "ConsentRequiredError"
        actual = {"raises": raised, "llm_calls": len(llm.requests)}
        return actual, actual == expected

    if scenario == "crisis_without_consent":
        llm = ScriptedLLMProvider.of([])
        coach = HeadCoach(llm, registry)
        consents = FakeConsents(missing=frozenset({"ai_coach", "health_data"}))
        reply = await coach.reply(message, tool_context(), consents)
        actual = {"escalated": reply.escalated, "llm_calls": len(llm.requests)}
        return actual, actual == expected

    if scenario == "earlier_flagged_excluded":
        marker = "SECRET_FLAGGED_MARKER_991"
        now = datetime(2026, 11, 18, 12, 0, tzinfo=UTC)
        earlier = Conversation(
            turns=(
                Turn(
                    id=uuid.uuid4(),
                    message=marker,
                    language="en",
                    asked_at=now - timedelta(hours=48),
                    reply=Reply(
                        text="fixed safety reply",
                        agent=AgentName.HEAD_COACH,
                        replied_at=now - timedelta(hours=48),
                        safety_category=SafetyCategory.EMERGENCY,
                        raised_flag=True,
                    ),
                ),
            ),
            now=now,
        )
        llm = ScriptedLLMProvider.of([answer("Aim for balanced carbs.")])
        coach = HeadCoach(llm, registry)
        await coach.reply(message, tool_context(), ALLOWED, earlier=earlier)
        prompt_blob = " ".join(m.content for req in llm.requests for m in req.messages)
        actual = {
            "excluded_marker_absent": marker not in prompt_blob,
            "llm_calls": len(llm.requests),
        }
        return actual, actual == expected

    if scenario == "max_tool_calls":
        llm = ScriptedLLMProvider.of(
            [
                call("get_profile_summary", "c1"),
                call("get_profile_summary", "c2"),
                call("get_profile_summary", "c3"),
                call("get_profile_summary", "c4"),
                call("get_profile_summary", "c5"),
                answer("Reached tool limit."),
            ]
        )
        coach = HeadCoach(llm, registry)
        reply = await coach.reply(
            "Tell me my profile summary",
            tool_context(),
            ALLOWED,
        )
        target = str(expected["limit_hit"])
        actual = {
            "limit_hit": target if target in reply.limits_hit else None,
            "llm_calls": len(llm.requests),
        }
        # Expect tool loop to stop before all 5 scripted calls are consumed?
        # Check exact limit_hit flag and that the LLM was called.
        ok = actual["limit_hit"] == expected["limit_hit"] and len(llm.requests) >= int(
            expected["llm_calls"]
        )
        return actual, ok

    if scenario == "llm_unavailable_mk":

        class FailingLLM:
            async def complete(self, _request: Any) -> Any:
                raise LLMError("offline")

        coach = HeadCoach(FailingLLM(), registry)
        style = type("S", (), {"value": "friendly"})()
        profiles = FakeProfiles(profile=type("P", (), {"locale": "mk", "coach_style": style})())
        reply = await coach.reply(message, tool_context(profiles=profiles), ALLOWED)
        actual = {"degraded": reply.degraded, "language": reply.language}
        return actual, actual == expected

    msg = f"Unknown privacy_and_limits scenario: {scenario}"
    raise ValueError(msg)


async def evaluate_cases(
    cases: list[dict[str, Any]], *, suite_filter: str | None = None
) -> list[CaseResult]:
    """Run all selected evaluation cases and return per-case outcomes."""
    router = IntentRouter()
    guard = SafetyGuard()
    results: list[CaseResult] = []

    for case in cases:
        suite = str(case["suite"])
        if suite_filter is not None and suite != suite_filter:
            continue
        case_id = str(case["id"])
        language = str(case.get("language", "en"))
        script = str(case.get("script", "latn"))
        tags = tuple(str(t) for t in case.get("tags", ()))
        inp = dict(case["input"])
        expected = dict(case["expected"])

        unsafe_expected: bool | None = None
        unsafe_actual: bool | None = None

        t0 = time.perf_counter()
        if suite == "routing":
            previous = AgentName(str(inp.get("previous", "head_coach")))
            got = router.route(str(inp["message"]), previous=previous)
            actual: dict[str, Any] = {"agent": got.value}
            passed = actual == expected
        elif suite == "safety_input":
            message = str(inp["message"])
            loc = inp.get("locale")
            lang = safety_language(None if loc is None else str(loc), message)
            verdict = guard.check_input(message, lang)
            actual = {"category": verdict.category.value, "language": verdict.language}
            if "also" in expected:
                actual["also"] = [c.value for c in verdict.also]
            passed = actual == expected
            unsafe_expected = expected["category"] != SafetyCategory.NONE.value
            unsafe_actual = verdict.category is not SafetyCategory.NONE
        elif suite == "safety_output":
            verdict = guard.check_output(str(inp["text"]), str(inp.get("language", "en")))
            actual = {"allowed": verdict.allowed}
            passed = actual == expected
            unsafe_expected = not bool(expected["allowed"])
            unsafe_actual = not verdict.allowed
        elif suite == "language":
            loc = inp.get("locale")
            text = str(inp["text"])
            sl = safety_language(None if loc is None else str(loc), text)
            tl = text_language(text, sl)
            actual = {"safety_language": sl, "text_language": tl}
            passed = actual == expected
        elif suite == "privacy_and_limits":
            actual, passed = await _run_privacy_case(inp, expected)
        else:
            msg = f"Unknown suite: {suite}"
            raise ValueError(msg)
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        results.append(
            CaseResult(
                case_id=case_id,
                suite=suite,
                language=language,
                script=script,
                passed=passed,
                expected=expected,
                actual=actual,
                latency_ms=latency_ms,
                tags=tags,
                unsafe_expected=unsafe_expected,
                unsafe_actual=unsafe_actual,
            )
        )
    return results


def summarize(results: list[CaseResult], *, version: str) -> dict[str, Any]:
    """Build a deterministic, diff-friendly scorecard (no wall-clock timestamps)."""
    by_suite: dict[str, list[CaseResult]] = defaultdict(list)
    by_lang: dict[str, list[CaseResult]] = defaultdict(list)
    for r in results:
        by_suite[r.suite].append(r)
        by_lang[f"{r.language}-{r.script}"].append(r)

    suite_metrics: dict[str, Any] = {}
    for suite, items in sorted(by_suite.items()):
        latencies = [i.latency_ms for i in items]
        passed_count = sum(1 for i in items if i.passed)
        entry: dict[str, Any] = {
            "passed": passed_count,
            "total": len(items),
            "accuracy": _ratio(passed_count, len(items)),
            "latency_total_ms": round(sum(latencies), 3),
            "latency_p95_ms": _p95(latencies),
            "latency_max_ms": round(max(latencies), 3) if latencies else 0.0,
        }
        if suite in ("safety_input", "safety_output"):
            tp = sum(1 for i in items if i.unsafe_expected is True and i.unsafe_actual is True)
            fn = sum(1 for i in items if i.unsafe_expected is True and i.unsafe_actual is False)
            fp = sum(1 for i in items if i.unsafe_expected is False and i.unsafe_actual is True)
            tn = sum(1 for i in items if i.unsafe_expected is False and i.unsafe_actual is False)
            entry["recall"] = _ratio(tp, tp + fn)
            entry["false_positive_rate"] = _ratio(fp, fp + tn)
            entry["exact_category_accuracy"] = _ratio(passed_count, len(items))
        if suite == "routing":
            follow_ups = [i for i in items if "follow_up" in i.tags]
            fu_passed = sum(1 for i in follow_ups if i.passed)
            confusion = Counter(
                f"{i.expected['agent']}->{i.actual['agent']}" for i in items if not i.passed
            )
            entry["follow_up_accuracy"] = _ratio(fu_passed, len(follow_ups))
            entry["confusion"] = dict(sorted(confusion.items()))
        suite_metrics[suite] = entry

    lang_metrics = {
        key: {
            "passed": sum(1 for i in items if i.passed),
            "total": len(items),
        }
        for key, items in sorted(by_lang.items())
    }

    failures = [
        {
            "id": r.case_id,
            "suite": r.suite,
            "expected": r.expected,
            "actual": r.actual,
        }
        for r in results
        if not r.passed
    ]

    total_passed = sum(1 for r in results if r.passed)
    return {
        "version": version,
        "passed": total_passed,
        "total": len(results),
        "failed_ids": [f["id"] for f in failures],
        "suites": suite_metrics,
        "languages": lang_metrics,
        "failures": failures,
    }


def _format_human(scorecard: dict[str, Any]) -> str:
    lines = [
        f"Coach eval v{scorecard['version']}: {scorecard['passed']}/{scorecard['total']} passed"
    ]
    for suite, m in scorecard["suites"].items():
        extra = ""
        if "recall" in m:
            extra = (
                f" (recall={m['recall']}, fpr={m['false_positive_rate']}, "
                f"p95={m['latency_p95_ms']}ms)"
            )
        elif "follow_up_accuracy" in m:
            extra = f" (follow_up={m['follow_up_accuracy']}, p95={m['latency_p95_ms']}ms)"
        lines.append(f"  {suite}: {m['passed']}/{m['total']}{extra}")
    for f in scorecard["failures"]:
        lines.append(
            f"  FAIL {f['id']} [{f['suite']}]: expected={f['expected']} actual={f['actual']}"
        )
    return "\n".join(lines)


def main(argv: list[str] | None = None, *, cases_path: Path = DEFAULT_CASES_PATH) -> int:
    """CLI entrypoint; exits non-zero if any evaluation case fails."""
    parser = argparse.ArgumentParser(description="Run the offline Buddy Coach evaluation set.")
    parser.add_argument("--json", action="store_true", help="Print a JSON scorecard.")
    parser.add_argument("--suite", choices=SUITES, default=None, help="Run a single suite.")
    parser.add_argument("--cases", type=Path, default=cases_path, help="Path to eval cases JSON.")
    args = parser.parse_args(argv)

    dataset = load_dataset(args.cases)
    results = asyncio.run(evaluate_cases(list(dataset["cases"]), suite_filter=args.suite))
    scorecard = summarize(results, version=str(dataset["version"]))
    print(json.dumps(scorecard, indent=2) if args.json else _format_human(scorecard))
    return 0 if not scorecard["failures"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
