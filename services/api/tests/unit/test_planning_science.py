"""Unit tests for the pure periodised training plan engine."""

from __future__ import annotations

from datetime import date

import pytest

from buddy_coach.science.planning import (
    MAX_PLAN_WEEKS,
    Phase,
    PlanGoal,
    PlanInput,
    SessionKind,
    adapt_week,
    generate_plan,
)
from buddy_coach.science.training import (
    DEFAULT_RESTART_FLOOR_SRPE,
    RampVerdict,
    ReadinessLevel,
    check_weekly_ramp,
    srpe_load,
)

START = date(2026, 11, 2)


def _inp(**overrides: object) -> PlanInput:
    base: dict[str, object] = {
        "goal_type": PlanGoal.ENDURANCE_EVENT,
        "experience": "intermediate",
        "available_days_per_week": 4,
        "minutes_per_session": 60,
        "start_day": START,
        "weeks_to_event": 12,
        "last_week_load": 1000.0,
    }
    base.update(overrides)
    return PlanInput(**base)  # type: ignore[arg-type]


def test_rolling_block_for_non_event_goal_has_four_weeks_and_deload() -> None:
    weeks = generate_plan(_inp(goal_type=PlanGoal.GENERAL_FITNESS, weeks_to_event=None))
    assert len(weeks) == 4
    assert [w.phase for w in weeks] == [Phase.BASE, Phase.BUILD, Phase.BUILD, Phase.RECOVERY]
    assert weeks[3].target_load < weeks[2].target_load


def test_event_plan_periodises_and_ends_with_taper() -> None:
    weeks = generate_plan(_inp(weeks_to_event=12))
    assert len(weeks) == 12
    assert weeks[-1].phase is Phase.TAPER
    assert Phase.BASE in [w.phase for w in weeks]
    assert Phase.BUILD in [w.phase for w in weeks]
    assert Phase.PEAK in [w.phase for w in weeks]
    assert Phase.RECOVERY in [w.phase for w in weeks]


@pytest.mark.parametrize("horizon", [1, 2, 3, 4, 5])
def test_short_event_horizons_always_end_with_taper(horizon: int) -> None:
    weeks = generate_plan(_inp(weeks_to_event=horizon))
    assert len(weeks) == horizon
    assert weeks[-1].phase is Phase.TAPER


def test_strength_goal_emphasises_strength_sessions() -> None:
    weeks = generate_plan(_inp(goal_type=PlanGoal.STRENGTH, weeks_to_event=None))
    kinds = [s.kind for s in weeks[0].sessions if s.kind is not SessionKind.REST]
    assert kinds.count(SessionKind.STRENGTH) >= 2


def test_beginner_52_week_plan_never_declines_after_deloads_or_exceeds_ramp() -> None:
    weeks = generate_plan(
        _inp(
            experience="beginner",
            available_days_per_week=5,
            minutes_per_session=90,
            weeks_to_event=52,
            last_week_load=800.0,
        )
    )
    assert len(weeks) == 52
    assert all(w.ramp.verdict is RampVerdict.OK for w in weeks)
    progressive = [w.target_load for w in weeks if w.phase not in (Phase.RECOVERY, Phase.TAPER)]
    assert progressive[-1] >= progressive[0]


def test_restart_week_with_seven_days_never_exceeds_floor_ramp() -> None:
    weeks = generate_plan(
        _inp(
            experience="beginner",
            available_days_per_week=7,
            minutes_per_session=60,
            weeks_to_event=4,
            last_week_load=0.0,
        )
    )
    assert weeks[0].ramp.verdict is RampVerdict.OK
    assert (
        check_weekly_ramp(
            0.0, weeks[0].target_load, "beginner", restart_floor=DEFAULT_RESTART_FLOOR_SRPE
        ).verdict
        is RampVerdict.OK
    )


def test_ramp_cap_never_fails_due_to_round_up_at_boundary() -> None:
    # 333.7 * 1.10 = 367.07 -> round(max_allowed, 1) = 367.1 would fail TOO_STEEP.
    weeks = generate_plan(
        _inp(
            experience="beginner",
            available_days_per_week=4,
            minutes_per_session=60,
            weeks_to_event=4,
            last_week_load=333.7,
        )
    )
    assert weeks[0].ramp.verdict is RampVerdict.OK
    assert check_weekly_ramp(333.7, weeks[0].target_load, "beginner").verdict is RampVerdict.OK


def test_valid_high_profile_minutes_are_accepted_and_rest_days_have_no_rpe() -> None:
    weeks = generate_plan(_inp(available_days_per_week=3, minutes_per_session=600))
    for w in weeks:
        assert w.target_load == round(sum(s.estimated_load for s in w.sessions), 1)
        for s in w.sessions:
            if s.kind is SessionKind.REST:
                assert s.duration_min == 0
                assert s.target_rpe is None
                assert s.estimated_load == 0.0
            else:
                assert s.target_rpe is not None
                assert s.estimated_load == round(srpe_load(s.duration_min, s.target_rpe), 1)


def test_seven_day_plan_has_recovery_and_no_adjacent_hard_days() -> None:
    weeks = generate_plan(_inp(available_days_per_week=7, experience="advanced"))
    hard = {SessionKind.INTERVALS, SessionKind.TEMPO, SessionKind.LONG}
    for w in weeks:
        kinds = [s.kind for s in w.sessions]
        assert SessionKind.RECOVERY in kinds
        for i in range(7):
            assert not (kinds[i] in hard and kinds[(i - 1) % 7] in hard)


def test_adapt_week_pain_overrides_green_readiness() -> None:
    week = generate_plan(_inp(available_days_per_week=4, weeks_to_event=4))[0]
    active = next(s for s in week.sessions if s.kind is not SessionKind.REST)
    adapted = adapt_week(week, ReadinessLevel.GREEN, today=active.day, pain_reported=True)
    updated = next(s for s in adapted.sessions if s.day == active.day)
    assert updated.kind is SessionKind.REST
    assert updated.estimated_load == 0.0
    assert adapted.target_load == round(sum(s.estimated_load for s in adapted.sessions), 1)


def test_adapt_week_red_converts_active_session_to_rest() -> None:
    week = generate_plan(_inp(available_days_per_week=4, weeks_to_event=4))[0]
    active = next(s for s in week.sessions if s.kind is not SessionKind.REST)
    adapted = adapt_week(week, ReadinessLevel.RED, today=active.day)
    updated = next(s for s in adapted.sessions if s.day == active.day)
    assert updated.kind is SessionKind.REST
    assert updated.estimated_load == 0.0


def test_adapt_week_amber_downgrades_hard_session_monotonically() -> None:
    weeks = generate_plan(_inp(available_days_per_week=5, weeks_to_event=10))
    build = next(w for w in weeks if w.phase is Phase.BUILD)
    hard = next(s for s in build.sessions if s.kind in (SessionKind.TEMPO, SessionKind.INTERVALS))
    adapted = adapt_week(build, ReadinessLevel.AMBER, today=hard.day)
    updated = next(s for s in adapted.sessions if s.day == hard.day)
    assert updated.kind is SessionKind.EASY
    assert updated.target_rpe is not None
    assert updated.target_rpe <= 5.0
    assert updated.estimated_load <= hard.estimated_load


def test_adapt_week_missed_days_never_crams_and_handles_outside_today() -> None:
    week = generate_plan(_inp(available_days_per_week=4, weeks_to_event=4))[0]
    active = next(s for s in week.sessions if s.kind is not SessionKind.REST)
    adapted = adapt_week(
        week,
        ReadinessLevel.RED,
        today=date(2030, 1, 1),  # outside the week
        missed_days=[active.day, active.day, date(2020, 1, 1)],
    )
    assert adapted.target_load < week.target_load
    assert next(s for s in adapted.sessions if s.day == active.day).kind is SessionKind.REST
    for orig, new in zip(week.sessions, adapted.sessions, strict=True):
        if orig.day != active.day:
            assert new == orig


@pytest.mark.parametrize(
    "overrides",
    [
        {"experience": "pro"},
        {"available_days_per_week": 0},
        {"available_days_per_week": 8},
        {"minutes_per_session": 9},
        {"minutes_per_session": 601},
        {"weeks_to_event": 0},
        {"weeks_to_event": MAX_PLAN_WEEKS + 1},
        {"last_week_load": -1.0},
        {"last_week_load": float("nan")},
        {"last_week_load": float("inf")},
    ],
)
def test_generate_plan_rejects_invalid_inputs(overrides: dict[str, object]) -> None:
    with pytest.raises(ValueError, match=r"must be|unknown"):
        generate_plan(_inp(**overrides))
