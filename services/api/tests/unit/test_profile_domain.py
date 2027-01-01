from __future__ import annotations

from datetime import date

import pytest

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.profile.domain import (
    CLEARABLE_POINTS,
    BodyArea,
    GoalSpec,
    GoalType,
    HealthCheck,
    HealthPoint,
    Sport,
    age_on,
    validate_adult,
    validate_goal,
    validate_weight_loss,
)

TODAY = date(2026, 11, 18)


@pytest.mark.parametrize(
    ("birth_year", "today", "expected"),
    [
        (1998, date(2026, 11, 18), 28),
        (1998, date(2026, 3, 1), 27),  # before the assumed mid-year birthday
        (2008, date(2026, 7, 1), 18),
    ],
)
def test_age_on(birth_year: int, today: date, expected: int) -> None:
    assert age_on(birth_year, today) == expected


def test_validate_adult_rejects_minors() -> None:
    with pytest.raises(ValidationFailedError, match="18 and over"):
        validate_adult(2010, TODAY)


def test_validate_adult_accepts_adults() -> None:
    validate_adult(1990, TODAY)


@pytest.mark.parametrize(
    "spec",
    [
        GoalSpec(goal_type=GoalType.LOSE_WEIGHT, target_weight_kg=72),
        GoalSpec(goal_type=GoalType.GAIN_WEIGHT, target_weight_kg=85),
        GoalSpec(
            goal_type=GoalType.ENDURANCE_EVENT,
            sport=Sport.TRIATHLON,
            target_date=date(2027, 6, 1),
            event_distance_km=113,
        ),
        GoalSpec(goal_type=GoalType.MOUNTAIN_SPORT, sport=Sport.SKI_TOURING),
        GoalSpec(goal_type=GoalType.GENERAL_FITNESS),
        GoalSpec(goal_type=GoalType.RECOMPOSITION, target_weight_kg=78),
    ],
)
def test_valid_goals_pass(spec: GoalSpec) -> None:
    validate_goal(spec, TODAY, current_weight_kg=79)


@pytest.mark.parametrize(
    ("spec", "message"),
    [
        (GoalSpec(goal_type=GoalType.LOSE_WEIGHT), "needs a target weight"),
        (GoalSpec(goal_type=GoalType.LOSE_WEIGHT, target_weight_kg=80), "below your current"),
        (GoalSpec(goal_type=GoalType.GAIN_WEIGHT, target_weight_kg=79), "above your current"),
        (GoalSpec(goal_type=GoalType.LOSE_WEIGHT, target_weight_kg=20), "between 30 and 300"),
        (GoalSpec(goal_type=GoalType.STRENGTH, target_weight_kg=70), "only applies to weight"),
        (
            GoalSpec(
                goal_type=GoalType.ENDURANCE_EVENT, sport=Sport.HIKING, target_date=date(2027, 1, 1)
            ),
            "needs a sport",
        ),
        (GoalSpec(goal_type=GoalType.ENDURANCE_EVENT, sport=Sport.RUNNING), "needs a target date"),
        (
            GoalSpec(goal_type=GoalType.GENERAL_FITNESS, event_distance_km=10),
            "only applies to endurance",
        ),
        (GoalSpec(goal_type=GoalType.MOUNTAIN_SPORT, sport=Sport.RUNNING), "mountain goal needs"),
        (GoalSpec(goal_type=GoalType.GENERAL_FITNESS, target_date=TODAY), "in the future"),
        (
            GoalSpec(goal_type=GoalType.GENERAL_FITNESS, target_date=date(2030, 1, 1)),
            "within 3 years",
        ),
    ],
)
def test_invalid_goals_fail_with_reason(spec: GoalSpec, message: str) -> None:
    with pytest.raises(ValidationFailedError, match=message):
        validate_goal(spec, TODAY, current_weight_kg=79)


def test_weight_direction_is_not_checked_without_current_weight() -> None:
    validate_goal(GoalSpec(goal_type=GoalType.LOSE_WEIGHT, target_weight_kg=90), TODAY, None)


def test_an_edit_skips_the_today_check_of_an_unchanged_date_only() -> None:
    passed = GoalSpec(
        goal_type=GoalType.ENDURANCE_EVENT, sport=Sport.RUNNING, target_date=date(2026, 11, 1)
    )
    validate_goal(passed, TODAY, None, check_date=False)
    with pytest.raises(ValidationFailedError, match="future"):
        validate_goal(passed, TODAY, None)
    with pytest.raises(ValidationFailedError, match="target date"):
        validate_goal(
            GoalSpec(goal_type=GoalType.ENDURANCE_EVENT, sport=Sport.RUNNING),
            TODAY,
            None,
            check_date=False,
        )


def test_an_edit_skips_the_direction_check_of_an_unchanged_weight_only() -> None:
    reached = GoalSpec(goal_type=GoalType.LOSE_WEIGHT, target_weight_kg=76)
    validate_goal(reached, TODAY, 75, check_weight_direction=False)
    with pytest.raises(ValidationFailedError, match="below"):
        validate_goal(reached, TODAY, 75)
    with pytest.raises(ValidationFailedError, match="between"):
        validate_goal(
            GoalSpec(goal_type=GoalType.LOSE_WEIGHT, target_weight_kg=20),
            TODAY,
            75,
            check_weight_direction=False,
        )


@pytest.mark.parametrize("points", [None, []])
def test_without_a_point_there_is_no_safe_start(points: list[HealthPoint] | None) -> None:
    assert not HealthCheck(points=points).safe_start


@pytest.mark.parametrize("point", HealthPoint)
def test_every_point_means_a_safe_start_until_a_doctor_clears_it(point: HealthPoint) -> None:
    assert HealthCheck(points=[point]).safe_start
    cleared = HealthCheck(points=[point], cleared=[point])
    # "Only under supervision" ends by taking it back, not by a doctor's word about something else.
    assert cleared.safe_start is (point not in CLEARABLE_POINTS)


def test_one_cleared_point_does_not_clear_another() -> None:
    both = [HealthPoint.INJURY, HealthPoint.CHEST_PAIN]
    assert HealthCheck(points=both, cleared=[HealthPoint.INJURY]).safe_start


def test_the_answers_are_kept_consistent() -> None:
    sent = HealthCheck(
        points=[HealthPoint.BONE_JOINT, HealthPoint.CHEST_PAIN, HealthPoint.BONE_JOINT],
        injury_areas=[BodyArea.KNEE],
        cleared=[HealthPoint.BONE_JOINT, HealthPoint.PREGNANCY_BIRTH],
    )
    assert sent.consistent() == HealthCheck(
        points=[HealthPoint.CHEST_PAIN, HealthPoint.BONE_JOINT],
        injury_areas=None,
        cleared=[HealthPoint.BONE_JOINT],
    )
    assert HealthCheck(None, [BodyArea.KNEE], [HealthPoint.INJURY]).consistent() == HealthCheck()


def test_no_weight_loss_goal_during_a_pregnancy_also_when_cleared_for_training() -> None:
    pregnant = HealthCheck([HealthPoint.PREGNANCY_BIRTH], None, [HealthPoint.PREGNANCY_BIRTH])
    with pytest.raises(ValidationFailedError, match="no goal to lose weight"):
        validate_weight_loss(GoalType.LOSE_WEIGHT, pregnant)
    validate_weight_loss(GoalType.GENERAL_FITNESS, pregnant)
    validate_weight_loss(GoalType.LOSE_WEIGHT, HealthCheck([HealthPoint.HIGH_BLOOD_PRESSURE]))
