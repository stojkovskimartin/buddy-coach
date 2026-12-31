"""Pure stdlib exporters for planned workouts: RFC 5545 ``.ics`` and structured ``.zwo`` XML.

Exports carry only session kind, duration, target RPE, and training phase — never ``user_id``,
``goal``, ``adapted_for_readiness``, or ``pain_reported``.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta

from buddy_coach.planning.schemas import PlannedSessionOut, PlannedWeekOut
from buddy_coach.science.planning import SessionKind

ICS_CONTENT_TYPE = "text/calendar; charset=utf-8"
ZWO_CONTENT_TYPE = "application/xml; charset=utf-8"
_FOLD_OCTETS = 75


def _ics_escape(value: str) -> str:
    """Escape text values per RFC 5545 §3.3.11 before folding."""
    normalised = value.replace("\r\n", "\n").replace("\r", "\n")
    return (
        normalised.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\n", "\\n")
    )


def _fold_ics_line(line: str) -> str:
    """Fold a content line at 75 UTF-8 octets using CRLF + single space, never splitting chars."""
    raw = line.encode("utf-8")
    if len(raw) <= _FOLD_OCTETS:
        return line
    parts: list[str] = []
    current = ""
    current_bytes = 0
    limit = _FOLD_OCTETS
    for ch in line:
        ch_bytes = len(ch.encode("utf-8"))
        if current_bytes + ch_bytes > limit:
            parts.append(current)
            current = ch
            current_bytes = ch_bytes
            limit = _FOLD_OCTETS - 1  # account for leading space on continuation lines
        else:
            current += ch
            current_bytes += ch_bytes
    if current:
        parts.append(current)
    return "\r\n ".join(parts)


def _rpe_label(rpe: float | None) -> str:
    return f"RPE {rpe:g}/10" if rpe is not None else "easy effort"


def _kind_label(kind: SessionKind) -> str:
    return kind.value.replace("_", " ").capitalize()


def export_week_ics(week: PlannedWeekOut, *, dtstamp: datetime) -> str:
    """Render all active sessions of ``week`` as an RFC 5545 calendar (all-day VEVENTs).

    Raises ``ValueError`` for a ``dtstamp`` without a time zone: it would be read as the server's
    local time.
    """
    if dtstamp.utcoffset() is None:
        raise ValueError("dtstamp needs a time zone")
    stamp_utc = dtstamp.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Buddy Coach//Training Plan//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
    ]
    for session in week.sessions:
        if session.kind is SessionKind.REST or session.duration_min <= 0:
            continue
        start = session.day.strftime("%Y%m%d")
        end = (session.day + timedelta(days=1)).strftime("%Y%m%d")
        label = _kind_label(session.kind)
        rpe = _rpe_label(session.target_rpe)
        summary = f"Buddy Coach: {label} ({session.duration_min} min)"
        description = (
            f"Planned {label.lower()} session ({session.duration_min} min, {rpe}). "
            f"Phase: {week.phase.value}."
        )
        lines.extend(
            [
                "BEGIN:VEVENT",
                # Stable day-only UID so re-importing after adaptation updates the event in place.
                f"UID:buddy-coach-{session.day.isoformat()}@buddy-coach.app",
                f"DTSTAMP:{stamp_utc}",
                f"DTSTART;VALUE=DATE:{start}",
                f"DTEND;VALUE=DATE:{end}",
                f"SUMMARY:{_ics_escape(summary)}",
                f"DESCRIPTION:{_ics_escape(description)}",
                "END:VEVENT",
            ]
        )
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold_ics_line(line) for line in lines) + "\r\n"


def _power_proxy(kind: SessionKind, rpe: float | None) -> float:
    """Conservative relative intensity (% FTP/threshold proxy) derived from target RPE."""
    defaults: dict[SessionKind, float] = {
        SessionKind.RECOVERY: 0.50,
        SessionKind.EASY: 0.65,
        SessionKind.LONG: 0.70,
        SessionKind.STRENGTH: 0.60,
        SessionKind.TEMPO: 0.85,
        SessionKind.INTERVALS: 1.00,
    }
    if rpe is None:
        return defaults.get(kind, 0.65)
    return round(min(1.10, max(0.45, 0.35 + (rpe * 0.065))), 2)


def export_session_zwo(session: PlannedSessionOut) -> str:
    """Render one active planned session as structured ``.zwo`` XML matching exact seconds.

    Omits ``sportType`` because ``PlannedSessionOut`` carries no sport. Intensity values are
    relative threshold proxies derived from ``target_rpe`` (not calibrated power targets).
    Raises ``ValueError`` for a rest day, a session without minutes (there is no workout) and for
    strength (``.zwo`` is a ride).
    """
    if session.kind is SessionKind.REST or session.duration_min <= 0:
        raise ValueError("a rest day has no workout to export")
    if session.kind is SessionKind.STRENGTH:
        raise ValueError("a strength session is not a ride")
    total_s = session.duration_min * 60
    root = ET.Element("workout_file")
    ET.SubElement(root, "author").text = "Buddy Coach"
    label = _kind_label(session.kind)
    ET.SubElement(root, "name").text = f"{session.day.isoformat()} {label}"
    ET.SubElement(root, "description").text = (
        f"Planned {label.lower()} session ({session.duration_min} min, "
        f"{_rpe_label(session.target_rpe)}). Relative intensity proxy derived from RPE."
    )
    workout = ET.SubElement(root, "workout")
    main_power = _power_proxy(session.kind, session.target_rpe)

    if total_s < 360:
        ET.SubElement(
            workout,
            "SteadyState",
            {"Duration": str(total_s), "Power": f"{main_power:.2f}"},
        )
    else:
        warm_s = min(600, max(120, (total_s // 5) // 60 * 60))
        cool_s = min(600, max(120, (total_s // 5) // 60 * 60))
        main_s = total_s - warm_s - cool_s
        ET.SubElement(
            workout,
            "Warmup",
            {
                "Duration": str(warm_s),
                "PowerLow": "0.45",
                "PowerHigh": f"{min(main_power, 0.70):.2f}",
            },
        )
        if session.kind is SessionKind.INTERVALS and main_s >= 240:
            rep_on = 120
            rep_off = 120
            reps = max(1, main_s // (rep_on + rep_off))
            used = reps * (rep_on + rep_off)
            ET.SubElement(
                workout,
                "IntervalsT",
                {
                    "Repeat": str(reps),
                    "OnDuration": str(rep_on),
                    "OffDuration": str(rep_off),
                    "OnPower": f"{main_power:.2f}",
                    "OffPower": "0.50",
                },
            )
            remainder = main_s - used
            if remainder > 0:
                ET.SubElement(
                    workout,
                    "SteadyState",
                    {"Duration": str(remainder), "Power": "0.55"},
                )
        else:
            ET.SubElement(
                workout,
                "SteadyState",
                {"Duration": str(main_s), "Power": f"{main_power:.2f}"},
            )
        ET.SubElement(
            workout,
            "Cooldown",
            {
                "Duration": str(cool_s),
                "PowerLow": f"{min(main_power, 0.65):.2f}",
                "PowerHigh": "0.40",
            },
        )

    raw_xml: bytes = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    return raw_xml.decode("utf-8") + "\n"
