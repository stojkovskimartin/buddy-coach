"""Unit tests for background job payload validation, backoff, and worker parsing."""

from __future__ import annotations

import sys
import uuid

import pytest

from buddy_coach.core.jobs import BACKOFF_MAX_SECONDS, backoff_seconds, validate_payload
from buddy_coach.integrations.domain import Provider
from buddy_coach.worker import PermanentJobError, main, parse_sync_payload


def test_validate_payload_accepts_flat_primitives_and_rejects_bad_shapes() -> None:
    good = {"user_id": str(uuid.uuid4()), "provider": "withings", "attempt": 1, "dry": False}
    assert validate_payload(good) == good

    with pytest.raises(ValueError, match="primitives"):
        validate_payload({"nested": {"a": 1}})
    with pytest.raises(ValueError, match="primitives"):
        validate_payload({"items": [1, 2]})
    with pytest.raises(ValueError, match="64"):
        validate_payload({"k" * 65: "v"})
    with pytest.raises(ValueError, match="128"):
        validate_payload({"v": "x" * 129})
    with pytest.raises(ValueError, match="512"):
        validate_payload({f"k{i}": "x" * 60 for i in range(10)})


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf")])
def test_validate_payload_refuses_numbers_json_does_not_have(value: float) -> None:
    assert validate_payload({"n": 1.5}) == {"n": 1.5}
    with pytest.raises(ValueError, match="JSON"):
        validate_payload({"n": value})


@pytest.mark.parametrize("value", ["0", "-1", "nan", "inf"])
def test_worker_refuses_a_poll_interval_that_is_not_positive_and_finite(
    value: str, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(sys, "argv", ["worker", f"--poll-seconds={value}"])
    with pytest.raises(SystemExit) as stopped:
        main()
    assert stopped.value.code == 2
    assert "positive, finite" in capsys.readouterr().err


def test_backoff_seconds_exponential_and_capped() -> None:
    assert backoff_seconds(0) == 30
    assert backoff_seconds(1) == 30
    assert backoff_seconds(2) == 60
    assert backoff_seconds(3) == 120
    assert backoff_seconds(10) == BACKOFF_MAX_SECONDS


def test_parse_sync_payload() -> None:
    uid = uuid.uuid4()
    assert parse_sync_payload({"user_id": str(uid), "provider": "polar"}) == (uid, Provider.POLAR)
    for bad in (
        {},
        {"user_id": "not-a-uuid", "provider": "polar"},
        {"user_id": str(uid), "provider": "strava"},
        {"user_id": 123, "provider": "whoop"},
    ):
        with pytest.raises(PermanentJobError, match="invalid_payload"):
            parse_sync_payload(bad)
