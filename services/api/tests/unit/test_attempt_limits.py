from __future__ import annotations

from datetime import UTC, datetime, timedelta

from buddy_coach.identity.domain import LIMITS, AttemptAction, Limit
from buddy_coach.identity.limits import window_start


def test_windows_are_fixed_and_aligned() -> None:
    quarter = Limit(10, timedelta(minutes=15))
    at = datetime(2026, 12, 2, 21, 44, 59, tzinfo=UTC)
    assert window_start(at, quarter) == datetime(2026, 12, 2, 21, 30, tzinfo=UTC)
    assert window_start(at + timedelta(seconds=1), quarter) == datetime(
        2026, 12, 2, 21, 45, tzinfo=UTC
    )
    hour = Limit(5, timedelta(hours=1))
    assert window_start(at, hour) == datetime(2026, 12, 2, 21, 0, tzinfo=UTC)


def test_every_limited_action_has_an_ip_and_an_account_limit() -> None:
    assert set(LIMITS) == set(AttemptAction)
    for per_ip, per_account in LIMITS.values():
        assert per_ip.count >= per_account.count > 0


def test_second_factor_limits() -> None:
    from buddy_coach.identity.domain import DAILY_ACCOUNT_LIMITS, LONGEST_WINDOW

    quarter = timedelta(minutes=15)
    assert LIMITS[AttemptAction.MFA] == (Limit(30, quarter), Limit(10, quarter))
    assert LIMITS[AttemptAction.MFA_MANAGE] == (Limit(10, quarter), Limit(5, quarter))
    assert DAILY_ACCOUNT_LIMITS[AttemptAction.MFA] == Limit(20, timedelta(days=1))
    assert timedelta(days=1) <= LONGEST_WINDOW
