"""Unit tests for the pure periodised training plan engine."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from buddy_coach.science.planning import (
    CYCLE_ANCHOR,
    SAFE_START_MAX_MINUTES,
    Phase,
    PlanGoal,
    PlanInput,
    PlannedWeek,
    SessionKind,
    adapt_week,
    phases_on,
    quiet_around_races,
    reference_load,
    week_plan,
)
from buddy_coach.science.training import (
    DEFAULT_RESTART_FLOOR_SRPE,
    SAFE_START_WEEKLY_INCREASE,
    RampVerdict,
    ReadinessLevel,
    check_weekly_ramp,
    srpe_load,
)

START = date(2026, 11, 2)


RACE_GOAL = PlanGoal.ENDURANCE_EVENT


def _inp(**overrides: object) -> PlanInput:
    base: dict[str, object] = {
        "goal_type": RACE_GOAL,
        "experience": "intermediate",
        "available_days_per_week": 4,
        "minutes_per_session": 60,
        "goal_since": START,
    }
    base.update(overrides)
    return PlanInput(**base)  # type: ignore[arg-type]


def _plan(weeks: int, load: float = 1000.0, **overrides: object) -> list[PlannedWeek]:
    """The weeks up to a race on a Sunday as the app plans them one by one, for an athlete who
    trained ``load`` in each of the two weeks before and then exactly as planned."""
    race = START + timedelta(days=7 * weeks - 1)
    return _weeks(weeks, load, **{"target_day": race, "races": frozenset({race}), **overrides})


def _weeks(
    weeks: int, load: float = 1000.0, start: date = START, **overrides: object
) -> list[PlannedWeek]:
    inp = _inp(**overrides)
    trained = {start - timedelta(weeks=1): load, start - timedelta(weeks=2): load}
    planned = []
    for n in range(weeks):
        week = week_plan(inp, start + timedelta(weeks=n), trained.__getitem__)
        trained[week.start_day] = week.target_load
        planned.append(week)
    return planned


def test_rolling_block_for_non_event_goal_has_four_weeks_and_deload() -> None:
    weeks = _weeks(4, start=CYCLE_ANCHOR, goal_type=PlanGoal.GENERAL_FITNESS)
    assert [w.phase for w in weeks] == [Phase.BASE, Phase.BUILD, Phase.BUILD, Phase.RECOVERY]
    assert weeks[3].target_load < weeks[2].target_load


def test_event_plan_periodises_and_ends_with_taper() -> None:
    weeks = _plan(12)
    assert len(weeks) == 12
    assert weeks[-1].phase is Phase.TAPER
    assert Phase.BASE in [w.phase for w in weeks]
    assert Phase.BUILD in [w.phase for w in weeks]
    assert Phase.PEAK in [w.phase for w in weeks]
    assert Phase.RECOVERY in [w.phase for w in weeks]


@pytest.mark.parametrize("horizon", [1, 2, 3, 4, 5])
def test_short_event_horizons_always_end_with_taper(horizon: int) -> None:
    weeks = _plan(horizon)
    assert len(weeks) == horizon
    assert weeks[-1].phase is Phase.TAPER


def test_strength_goal_emphasises_strength_sessions() -> None:
    weeks = _weeks(1, start=CYCLE_ANCHOR, goal_type=PlanGoal.STRENGTH)
    kinds = [s.kind for s in weeks[0].sessions if s.kind is not SessionKind.REST]
    assert kinds.count(SessionKind.STRENGTH) >= 2


def test_beginner_52_week_plan_never_declines_after_deloads_or_exceeds_ramp() -> None:
    weeks = _plan(
        52, 800.0, experience="beginner", available_days_per_week=5, minutes_per_session=90
    )
    assert len(weeks) == 52
    assert all(w.ramp.verdict is RampVerdict.OK for w in weeks)
    progressive = [w.target_load for w in weeks if w.phase not in (Phase.RECOVERY, Phase.TAPER)]
    assert progressive[-1] >= progressive[0]


def test_restart_week_with_seven_days_never_exceeds_floor_ramp() -> None:
    weeks = _plan(4, 0.0, experience="beginner", available_days_per_week=7, minutes_per_session=60)
    assert weeks[0].ramp.verdict is RampVerdict.OK
    assert (
        check_weekly_ramp(
            0.0, weeks[0].target_load, "beginner", restart_floor=DEFAULT_RESTART_FLOOR_SRPE
        ).verdict
        is RampVerdict.OK
    )


def test_ramp_cap_never_fails_due_to_round_up_at_boundary() -> None:
    # 333.7 * 1.10 = 367.07 -> round(max_allowed, 1) = 367.1 would fail TOO_STEEP.
    weeks = _plan(
        4, 333.7, experience="beginner", available_days_per_week=4, minutes_per_session=60
    )
    assert weeks[0].ramp.verdict is RampVerdict.OK
    assert check_weekly_ramp(333.7, weeks[0].target_load, "beginner").verdict is RampVerdict.OK


def test_valid_high_profile_minutes_are_accepted_and_rest_days_have_no_rpe() -> None:
    weeks = _plan(12, available_days_per_week=3, minutes_per_session=600)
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
    weeks = _plan(12, available_days_per_week=7, experience="advanced")
    hard = {SessionKind.INTERVALS, SessionKind.TEMPO, SessionKind.LONG}
    for w in weeks:
        kinds = [s.kind for s in w.sessions]
        assert SessionKind.RECOVERY in kinds
        for i in range(7):
            assert not (kinds[i] in hard and kinds[(i - 1) % 7] in hard)


def test_adapt_week_pain_overrides_green_readiness() -> None:
    week = _plan(4)[0]
    active = next(s for s in week.sessions if s.kind is not SessionKind.REST)
    adapted = adapt_week(week, ReadinessLevel.GREEN, today=active.day, pain_reported=True)
    updated = next(s for s in adapted.sessions if s.day == active.day)
    assert updated.kind is SessionKind.REST
    assert updated.estimated_load == 0.0
    assert adapted.target_load == round(sum(s.estimated_load for s in adapted.sessions), 1)


def test_adapt_week_red_converts_active_session_to_rest() -> None:
    week = _plan(4)[0]
    active = next(s for s in week.sessions if s.kind is not SessionKind.REST)
    adapted = adapt_week(week, ReadinessLevel.RED, today=active.day)
    updated = next(s for s in adapted.sessions if s.day == active.day)
    assert updated.kind is SessionKind.REST
    assert updated.estimated_load == 0.0


def test_adapt_week_amber_downgrades_hard_session_monotonically() -> None:
    weeks = _plan(10, available_days_per_week=5)
    build = next(w for w in weeks if w.phase is Phase.BUILD)
    hard = next(s for s in build.sessions if s.kind in (SessionKind.TEMPO, SessionKind.INTERVALS))
    adapted = adapt_week(build, ReadinessLevel.AMBER, today=hard.day)
    updated = next(s for s in adapted.sessions if s.day == hard.day)
    assert updated.kind is SessionKind.EASY
    assert updated.target_rpe is not None
    assert updated.target_rpe <= 5.0
    assert updated.estimated_load <= hard.estimated_load


def test_adapt_week_missed_days_never_crams_and_handles_outside_today() -> None:
    week = _plan(4)[0]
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
        {"goal_type": "marathon"},
        {"restart_floor": -1.0},
    ],
)
def test_week_plan_rejects_invalid_inputs(overrides: dict[str, object]) -> None:
    with pytest.raises(ValueError, match=r"must be|unknown"):
        _weeks(1, **overrides)


@pytest.mark.parametrize("load", [-1.0, float("nan"), float("inf")])
def test_week_plan_rejects_an_impossible_load(load: float) -> None:
    with pytest.raises(ValueError, match="must be a finite"):
        _weeks(1, load)


def _phase(week: date, **goal: object) -> Phase:
    phases, index = phases_on(_inp(**goal), week)
    return phases[index]


def test_a_race_more_than_a_year_away_follows_the_cycle_until_its_block_begins() -> None:
    race = START + timedelta(weeks=60, days=6)
    phases = [_phase(START + timedelta(weeks=n), target_day=race) for n in range(61)]
    assert Phase.TAPER not in phases[:59]
    assert phases[-2:] == [Phase.TAPER, Phase.TAPER]


def test_a_race_goal_set_in_the_race_week_is_a_taper_and_later_the_cycle_goes_on() -> None:
    race = START + timedelta(days=1)
    assert _phase(START, target_day=race) is Phase.TAPER
    later = START + timedelta(weeks=2)
    assert _phase(later, target_day=race, races=[race]) is _phase(later)


def test_an_earlier_race_brings_a_recovery_week_but_never_replaces_the_taper() -> None:
    race = START + timedelta(weeks=12, days=6)
    early, late = START + timedelta(weeks=5, days=6), race - timedelta(weeks=1)
    after_early = START + timedelta(weeks=6)
    assert _phase(after_early, target_day=race, races=[race]) is not Phase.RECOVERY
    assert _phase(after_early, target_day=race, races=[race, early]) is Phase.RECOVERY
    last_week = START + timedelta(weeks=12)
    assert _phase(last_week, target_day=race, races=[race, late]) is Phase.TAPER


def test_reference_after_a_lighter_week_counts_only_what_was_trained() -> None:
    assert reference_load(750, 1000, 750) == 1000  # done as planned: the load before it
    assert reference_load(375, 1000, 750) == 500  # half of it
    assert reference_load(0, 1000, 750) == 0  # ill: restart
    assert reference_load(1200, 1000, 750) == 1200  # trained on instead


def test_quiet_days_around_a_race_only_lower_the_load() -> None:
    week = _weeks(2, start=CYCLE_ANCHOR, available_days_per_week=7)[1]
    race = CYCLE_ANCHOR + timedelta(days=10)
    quiet = quiet_around_races(week, [race])
    for before, after in zip(week.sessions, quiet.sessions, strict=True):
        assert after.estimated_load <= before.estimated_load
        days = (before.day - race).days
        if days == 0:
            assert after.kind is SessionKind.REST
        elif days >= -1:
            assert after.kind in (SessionKind.EASY, SessionKind.RECOVERY, SessionKind.REST)
        else:
            assert after == before
    assert quiet.target_load == round(sum(s.estimated_load for s in quiet.sessions), 1)


QUIET = {SessionKind.EASY, SessionKind.RECOVERY, SessionKind.REST}


@pytest.mark.parametrize("goal", PlanGoal)
@pytest.mark.parametrize("experience", ["beginner", "elite"])
@pytest.mark.parametrize("days", [1, 4, 7])
@pytest.mark.parametrize("load", [0.0, 400.0, 3000.0])
def test_a_safe_start_is_easy_short_and_grows_slowly(
    goal: PlanGoal, experience: str, days: int, load: float
) -> None:
    weeks = _weeks(
        8,
        load,
        start=CYCLE_ANCHOR,
        goal_type=goal,
        experience=experience,
        available_days_per_week=days,
        minutes_per_session=180,
        safe_start=True,
    )
    for n, week in enumerate(weeks):
        assert {s.kind for s in week.sessions} <= QUIET
        assert max(s.duration_min for s in week.sessions) <= SAFE_START_MAX_MINUTES
        assert all(s.target_rpe is None or s.target_rpe <= 4 for s in week.sessions)
        assert week.ramp.verdict is RampVerdict.OK
        before = [load, *(w.target_load for w in weeks)][: n + 1]
        cap = max(*before, DEFAULT_RESTART_FLOOR_SRPE) * (1 + SAFE_START_WEEKLY_INCREASE)
        assert week.target_load <= cap


def test_a_safe_start_keeps_shorter_sessions_and_the_race_day_free() -> None:
    weeks = _plan(3, minutes_per_session=20, safe_start=True)
    assert max(s.duration_min for w in weeks for s in w.sessions) <= 20
    assert weeks[-1].sessions[-1].kind is SessionKind.REST


def test_the_plan_is_the_usual_one_again_after_the_safe_start() -> None:
    assert _weeks(8, safe_start=False) == _weeks(8)
    assert _weeks(8, safe_start=True) != _weeks(8)


def test_the_ramp_is_lower_during_a_safe_start() -> None:
    assert check_weekly_ramp(1000, 1080, "elite").verdict is RampVerdict.OK
    lower = check_weekly_ramp(1000, 1080, "elite", safe_start=True)
    assert (lower.verdict, lower.max_allowed_load) == (RampVerdict.TOO_STEEP, 1050)
