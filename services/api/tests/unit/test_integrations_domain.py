"""Reading Withings measurements; connection status and import choices."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from buddy_coach.integrations.domain import (
    ConnectionStatus,
    DataKind,
    Provider,
    SyncOutcome,
    chosen_kinds,
    connection_status,
    parse_withings_measures,
    rereads_on_resume,
)

NOW = datetime(2026, 11, 19, 7, 0, tzinfo=UTC)


def _group(
    grpid: int, at: int, measures: list[dict[str, int]], attrib: int = 0
) -> dict[str, object]:
    return {"grpid": grpid, "date": at, "attrib": attrib, "measures": measures}


def test_weights_are_converted_to_kg_and_other_measures_ignored() -> None:
    at = int(NOW.timestamp()) - 3600
    body = {
        "updatetime": 1_800_000_000,
        "more": 1,
        "offset": 300,
        "measuregrps": [
            _group(
                1,
                at,
                [{"type": 1, "value": 72400, "unit": -3}, {"type": 6, "value": 1820, "unit": -2}],
            ),
            _group(2, at, [{"type": 1, "value": 7815, "unit": -2}]),
            _group(3, at, [{"type": 4, "value": 182, "unit": -2}]),  # height only
        ],
    }

    page = parse_withings_measures(body, NOW)

    assert [(r.external_id, r.weight_kg) for r in page.readings] == [("1", 72.4), ("2", 78.15)]
    assert page.readings[0].measured_at == datetime(2026, 11, 19, 6, 0, tzinfo=UTC)
    assert (page.update_time, page.more, page.offset) == (1_800_000_000, True, 300)


def test_guests_and_readings_from_the_future_are_left_out() -> None:
    weight = [{"type": 1, "value": 70000, "unit": -3}]
    now = int(NOW.timestamp())
    body = {
        "measuregrps": [
            _group(1, now - 60, weight, attrib=1),  # the scale could not tell who it was
            _group(2, now + 7200, weight),  # a wrong scale clock
            _group(3, now + 600, weight),  # within the clock tolerance
        ]
    }

    page = parse_withings_measures(body, NOW)

    assert [r.external_id for r in page.readings] == ["3"]
    assert (page.update_time, page.more, page.offset) == (None, False, 0)


@pytest.mark.parametrize(
    ("connected", "needs_reauth", "last", "status"),
    [
        (False, False, None, ConnectionStatus.NOT_CONNECTED),
        (True, False, None, ConnectionStatus.CONNECTED),
        (True, False, SyncOutcome.OK, ConnectionStatus.CONNECTED),
        (True, False, SyncOutcome.FAILED, ConnectionStatus.ERROR),
        (True, True, SyncOutcome.REAUTH, ConnectionStatus.NEEDS_REAUTH),
        (True, True, SyncOutcome.FAILED, ConnectionStatus.NEEDS_REAUTH),
    ],
)
def test_the_status_follows_the_connection_and_its_newest_run(
    connected: bool, needs_reauth: bool, last: SyncOutcome | None, status: ConnectionStatus
) -> None:
    assert (
        connection_status(connected=connected, needs_reauth=needs_reauth, last_outcome=last)
        is status
    )


def test_every_kind_is_imported_unless_switched_off() -> None:
    assert chosen_kinds(Provider.WITHINGS, None) == [DataKind.WEIGHTS]
    assert chosen_kinds(Provider.WITHINGS, []) == [DataKind.WEIGHTS]
    assert chosen_kinds(Provider.WITHINGS, ["weights"]) == []
    assert chosen_kinds(Provider.POLAR, ["weights"]) == [DataKind.WORKOUTS]


def test_recovery_is_off_until_it_is_switched_on() -> None:
    assert DataKind.RECOVERY not in chosen_kinds(Provider.WHOOP, [], [])
    assert chosen_kinds(Provider.WHOOP, [], ["recovery"]) == [
        DataKind.WORKOUTS,
        DataKind.RECOVERY,
    ]
    assert chosen_kinds(Provider.WHOOP, ["workouts"], ["recovery"]) == [DataKind.RECOVERY]


def test_switching_recovery_never_reads_the_other_kinds_again() -> None:
    weights, recovery = DataKind.WEIGHTS, DataKind.RECOVERY
    assert rereads_on_resume([weights], [weights, recovery]) is False
    assert rereads_on_resume([recovery], [recovery, weights]) is False  # the cursor stood still


def test_resuming_reads_again_only_when_another_kind_kept_the_cursor_moving() -> None:
    weights, workouts = DataKind.WEIGHTS, DataKind.WORKOUTS
    assert rereads_on_resume([], [weights]) is False  # paused: the provider was not asked
    assert rereads_on_resume([workouts], [workouts, weights]) is True
    assert rereads_on_resume([weights], [weights]) is False  # nothing switched on
    assert rereads_on_resume([weights, workouts], [weights]) is False  # only switched off
