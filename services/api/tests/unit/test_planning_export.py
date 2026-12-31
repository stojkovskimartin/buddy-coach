"""Unit tests for pure RFC 5545 .ics and structured .zwo planned-workout exporters."""

from __future__ import annotations

import xml.etree.ElementTree as ET
from datetime import UTC, date, datetime, timedelta, timezone

import pytest

from buddy_coach.planning.export import (
    _fold_ics_line,
    export_session_zwo,
    export_week_ics,
)
from buddy_coach.planning.schemas import PlannedSessionOut, PlannedWeekOut
from buddy_coach.science.planning import Phase, PlanGoal, SessionKind
from buddy_coach.science.training import RampVerdict, ReadinessLevel

DTSTAMP = datetime(2026, 12, 31, 10, 15, 0, tzinfo=UTC)


def _week() -> PlannedWeekOut:
    sessions = [
        PlannedSessionOut(
            day=date(2026, 12, 28),
            kind=SessionKind.EASY,
            duration_min=45,
            target_rpe=4.0,
            estimated_load=180.0,
        ),
        PlannedSessionOut(
            day=date(2026, 12, 29),
            kind=SessionKind.REST,
            duration_min=0,
            target_rpe=None,
            estimated_load=0.0,
        ),
        PlannedSessionOut(
            day=date(2026, 12, 30),
            kind=SessionKind.INTERVALS,
            duration_min=50,
            target_rpe=8.0,
            estimated_load=400.0,
        ),
    ]
    return PlannedWeekOut(
        week_start=date(2026, 12, 28),
        today=date(2026, 12, 31),
        goal=PlanGoal.LOSE_WEIGHT,
        phase=Phase.BUILD,
        target_load=580.0,
        max_allowed_load=650.0,
        ramp_verdict=RampVerdict.OK,
        adapted_for_readiness=ReadinessLevel.AMBER,
        pain_reported=True,
        today_session=sessions[0],
        sessions=sessions,
    )


def _zwo_total_seconds(xml_text: str) -> int:
    root = ET.fromstring(xml_text)  # noqa: S314  # parses our own generated XML in test
    workout = root.find("workout")
    assert workout is not None
    total = 0
    for node in workout:
        if node.tag == "IntervalsT":
            rep = int(node.attrib["Repeat"])
            on = int(node.attrib["OnDuration"])
            off = int(node.attrib["OffDuration"])
            total += rep * (on + off)
        else:
            total += int(node.attrib["Duration"])
    return total


def test_export_week_ics_rfc5545_and_privacy() -> None:
    ics = export_week_ics(_week(), dtstamp=DTSTAMP)
    assert ics.endswith("\r\n")
    assert "BEGIN:VCALENDAR\r\n" in ics
    assert "END:VCALENDAR\r\n" in ics
    assert ics.count("BEGIN:VEVENT\r\n") == 2  # rest day omitted
    assert "UID:buddy-coach-2026-12-28@buddy-coach.app\r\n" in ics
    assert "DTSTAMP:20261231T101500Z\r\n" in ics
    assert "DTSTART;VALUE=DATE:20261228\r\n" in ics
    assert "DTEND;VALUE=DATE:20261229\r\n" in ics
    # Never leaks private context fields into calendar export.
    low = ics.lower()
    for secret in ("lose_weight", "amber", "pain", "readiness"):
        assert secret not in low


def test_fold_ics_line_respects_utf8_boundaries() -> None:
    long_line = "DESCRIPTION:" + "é" * 60
    folded = _fold_ics_line(long_line)
    parts = folded.split("\r\n")
    assert len(parts) > 1
    assert parts[1].startswith(" ")
    for part in parts:
        assert len(part.encode("utf-8")) <= 75
    assert parts[0] + "".join(p[1:] for p in parts[1:]) == long_line


@pytest.mark.parametrize("duration_min", [1, 5, 8, 10, 45, 90, 180])
@pytest.mark.parametrize(
    "kind", [k for k in SessionKind if k not in (SessionKind.REST, SessionKind.STRENGTH)]
)
def test_export_session_zwo_exact_seconds_for_all_durations(
    duration_min: int, kind: SessionKind
) -> None:
    session = PlannedSessionOut(
        day=date(2026, 12, 30),
        kind=kind,
        duration_min=duration_min,
        target_rpe=None if duration_min == 1 else 7.0,
        estimated_load=100.0,
    )
    xml_text = export_session_zwo(session)
    assert _zwo_total_seconds(xml_text) == duration_min * 60
    root = ET.fromstring(xml_text)  # noqa: S314  # parses our own generated XML in test
    assert root.find("sportType") is None  # never guesses a sport


@pytest.mark.parametrize(
    ("kind", "duration_min"),
    [
        (SessionKind.REST, 0),
        (SessionKind.REST, 30),
        (SessionKind.EASY, 0),
        (SessionKind.EASY, -5),
        (SessionKind.STRENGTH, 45),
    ],
)
def test_export_session_zwo_refuses_what_is_no_workout(
    kind: SessionKind, duration_min: int
) -> None:
    session = PlannedSessionOut(
        day=date(2026, 12, 30),
        kind=kind,
        duration_min=duration_min,
        target_rpe=None,
        estimated_load=0.0,
    )
    with pytest.raises(ValueError, match=r"rest day|not a ride"):
        export_session_zwo(session)


def test_export_week_ics_refuses_a_time_without_a_zone_and_converts_others() -> None:
    with pytest.raises(ValueError, match="time zone"):
        export_week_ics(_week(), dtstamp=DTSTAMP.replace(tzinfo=None))
    zurich = DTSTAMP.astimezone(timezone(timedelta(hours=1)))
    assert "DTSTAMP:20261231T101500Z\r\n" in export_week_ics(_week(), dtstamp=zurich)
