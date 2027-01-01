"""Every rule a user can break in the apps is named, so they can say it in the user's language."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import date, timedelta

import pytest

from buddy_coach.checkin.domain import MAX_LATE_DAYS, validate_day
from buddy_coach.core.errors import ValidationFailedError, problem_response
from buddy_coach.meals.domain import MAX_DAYS_BACK, check_day
from buddy_coach.media.domain import process_photo
from buddy_coach.profile.domain import (
    MAX_GOAL_HORIZON_DAYS,
    GoalSpec,
    GoalType,
    HealthCheck,
    HealthPoint,
    validate_adult,
    validate_date_change,
    validate_goal,
    validate_weight_loss,
)
from buddy_coach.workouts.fit import workouts_from_fit
from tests.support import FIT_RUN, fit_file

TODAY = date(2026, 11, 19)


def _goal(days: int) -> None:
    spec = GoalSpec(GoalType.GENERAL_FITNESS, target_date=TODAY + timedelta(days=days))
    validate_goal(spec, TODAY, 70)


@pytest.mark.parametrize(
    ("refuse", "reason"),
    [
        (lambda: validate_adult(TODAY.year - 15, TODAY), "under_age"),
        (lambda: _goal(0), "goal_date_past"),
        (lambda: _goal(MAX_GOAL_HORIZON_DAYS + 1), "goal_date_far"),
        (
            lambda: validate_date_change(GoalType.ENDURANCE_EVENT, TODAY, TODAY),
            "goal_date_reached",
        ),
        (
            lambda: validate_weight_loss(
                GoalType.LOSE_WEIGHT, HealthCheck(points=[HealthPoint.PREGNANCY_BIRTH])
            ),
            "no_weight_loss_now",
        ),
        (lambda: validate_day(TODAY + timedelta(days=1), TODAY), "checkin_in_future"),
        (
            lambda: validate_day(TODAY - timedelta(days=MAX_LATE_DAYS + 1), TODAY),
            "checkin_too_late",
        ),
        (lambda: check_day(TODAY + timedelta(days=1), TODAY), "food_in_future"),
        (lambda: check_day(TODAY - timedelta(days=MAX_DAYS_BACK + 1), TODAY), "food_too_old"),
        (lambda: process_photo(b"\xff\xd8\xff broken"), "photo_format"),
        (lambda: workouts_from_fit(fit_file(*[FIT_RUN] * 501)), "fit_too_many_sessions"),
        (lambda: workouts_from_fit(fit_file(FIT_RUN) * 501), "fit_too_large"),
        (
            lambda: workouts_from_fit(fit_file({**FIT_RUN, "total_distance": 2_000_000})),
            "fit_implausible",
        ),
    ],
)
def test_the_answer_keeps_the_general_code_and_names_the_rule(
    refuse: Callable[[], object], reason: str
) -> None:
    with pytest.raises(ValidationFailedError) as refused:
        refuse()
    body = json.loads(bytes(problem_response(refused.value).body))
    assert (body["status"], body["code"], body["reason"]) == (422, "validation_failed", reason)


def test_a_rule_without_a_name_sends_no_reason() -> None:
    assert "reason" not in json.loads(bytes(problem_response(ValidationFailedError("No.")).body))


def test_an_unreadable_photo_says_what_to_do() -> None:
    with pytest.raises(ValidationFailedError, match="Choose another one"):
        process_photo(b"\xff\xd8\xff broken")
