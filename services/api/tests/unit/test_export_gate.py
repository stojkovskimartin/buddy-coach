"""Places and single-use tickets for ZIP exports (ADR-0025)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from buddy_coach.privacy.gate import (
    TICKET_TTL,
    ExportGate,
    ExportRunningError,
    ExportTicketError,
    ExportUnavailableError,
)

NOW = datetime(2026, 12, 23, 9, 0, tzinfo=UTC)
ANN, BEN, CLEO = (uuid.UUID(int=n) for n in (1, 2, 3))


def test_a_ticket_starts_its_users_export_once() -> None:
    gate = ExportGate()
    ann, ben = gate.issue(ANN, NOW), gate.issue(BEN, NOW)

    assert gate.redeem(ben, NOW) == BEN
    assert gate.redeem(ann, NOW) == ANN
    with pytest.raises(ExportTicketError):
        gate.redeem(ann, NOW)


@pytest.mark.parametrize("ticket", ["", "unknown"])
def test_an_unknown_ticket_is_refused(ticket: str) -> None:
    gate = ExportGate()
    gate.issue(ANN, NOW)
    with pytest.raises(ExportTicketError):
        gate.redeem(ticket, NOW)


def test_a_ticket_lives_for_seconds_only() -> None:
    gate = ExportGate()
    ticket = gate.issue(ANN, NOW)
    with pytest.raises(ExportTicketError):
        gate.redeem(ticket, NOW + TICKET_TTL)
    assert gate.redeem(ticket, NOW + TICKET_TTL - timedelta(seconds=1)) == ANN


def test_a_new_ticket_replaces_the_users_unused_one() -> None:
    gate = ExportGate()
    first, second = gate.issue(ANN, NOW), gate.issue(ANN, NOW)
    with pytest.raises(ExportTicketError):
        gate.redeem(first, NOW)
    assert gate.redeem(second, NOW) == ANN


def test_asking_takes_no_place_and_keeps_the_users_ticket() -> None:
    gate = ExportGate()
    ticket = gate.issue(ANN, NOW)
    for user in [ANN, BEN, CLEO]:
        gate.check(user, NOW)
    assert gate.redeem(ticket, NOW) == ANN


def test_an_export_started_without_its_ticket_uses_the_ticket_up() -> None:
    gate = ExportGate()
    ticket = gate.issue(ANN, NOW)
    gate.start(ANN, NOW)
    with pytest.raises(ExportTicketError):
        gate.redeem(ticket, NOW)


def test_one_export_at_a_time_per_user() -> None:
    gate = ExportGate()
    gate.start(ANN, NOW)
    with pytest.raises(ExportRunningError):
        gate.start(ANN, NOW)
    with pytest.raises(ExportRunningError):
        gate.issue(ANN, NOW)
    gate.finish(ANN)
    gate.start(ANN, NOW)


def test_two_exports_at_a_time_in_total_waiting_tickets_included() -> None:
    gate = ExportGate()
    gate.start(ANN, NOW)
    gate.issue(BEN, NOW)
    with pytest.raises(ExportUnavailableError):
        gate.issue(CLEO, NOW)
    with pytest.raises(ExportUnavailableError):
        gate.start(CLEO, NOW)

    gate.start(CLEO, NOW + TICKET_TTL)  # the unused ticket gave its place back
    gate.finish(ANN)
    assert gate.issue(BEN, NOW + TICKET_TTL)
