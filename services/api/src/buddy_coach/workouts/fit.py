"""Workouts from FIT files, the activity format of almost every sports watch (Garmin, Coros,
Polar, Suunto, Wahoo, ...), read with Garmin's official FIT SDK."""

from __future__ import annotations

import hashlib
import io
import time
from collections import Counter
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any

from garmin_fit_sdk import Decoder, Profile, Stream

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.workouts.domain import MAX_IMPORT_BATCH, ActivityType, WorkoutSource
from buddy_coach.workouts.schemas import ImportedWorkout, RejectedWorkout

MAX_FIT_BYTES = 10 * 1024 * 1024
EARLIEST = datetime(2000, 1, 1, tzinfo=UTC)
"""A start before this is an unset watch clock (FIT time 0 is 1989)."""
MAX_DECODE_SECONDS = 20.0
"""Processor time for one file: other uploads wait for it, other requests do not. A recording of
2.3 days at one record a second (FIT, 8 MB) takes about 7 s on a laptop."""
MAX_FIT_FILES = 500
"""FIT files can be chained in one."""
MAX_FIT_MESSAGES = 500_000
"""The decoder keeps an entry for every message; at one a second this is almost six days."""
MAX_FIT_SETUP_MESSAGES = 1000
"""Messages about the file and its own fields. Real files have fewer than 100."""
AVG_HR_LIMIT = 230
MAX_HR_LIMIT = 240
"""The highest average and maximum heart rate a workout can have (``WorkoutData``)."""
NO_START = "started_at: missing"
TOO_SHORT = "duration_min: too_short"
"""Why a session of a file is skipped, in the form of ``RejectedWorkout.reason``."""

UNREADABLE = (
    "This file cannot be read: it is not a FIT, GPX or TCX file or it is damaged. "
    "Export it again from your watch or its app."
)
TOO_LARGE = "This file is too large to read. Export the activity alone and upload that file."


class FitUnreadableError(ValidationFailedError):
    """The upload is not a FIT file, or a damaged one."""

    code = "fit_unreadable"


class FitNoActivityError(ValidationFailedError):
    """A readable FIT file without an activity (e.g. a course or the watch's settings)."""

    code = "fit_no_activity"


_SESSION = Profile["mesg_num"]["SESSION"]
_SETUP = {
    Profile["mesg_num"][name] for name in ("FILE_ID", "DEVELOPER_DATA_ID", "FIELD_DESCRIPTION")
}
_KEPT_FIELDS = {
    Profile["mesg_num"]["FILE_ID"]: {"serial_number", "time_created"},
    _SESSION: {
        "start_time",
        "total_timer_time",
        "total_elapsed_time",
        "total_distance",
        "total_ascent",
        "total_calories",
        "avg_heart_rate",
        "max_heart_rate",
        "sport",
        "sub_sport",
    },
}
"""All that is read from a FIT file, by message."""

_SPORTS = {
    "running": ActivityType.RUNNING,
    "cycling": ActivityType.CYCLING,
    "e_biking": ActivityType.CYCLING,
    "swimming": ActivityType.SWIMMING,
    "walking": ActivityType.WALKING,
    "hiking": ActivityType.HIKING,
    "alpine_skiing": ActivityType.ALPINE_SKIING,
    "cross_country_skiing": ActivityType.CROSS_COUNTRY_SKIING,
    "rowing": ActivityType.ROWING,
    "rock_climbing": ActivityType.CLIMBING,
    "hiit": ActivityType.HIIT,
    "soccer": ActivityType.TEAM_SPORT,
    "basketball": ActivityType.TEAM_SPORT,
    "american_football": ActivityType.TEAM_SPORT,
}
_SUB_SPORTS = {
    ("running", "trail"): ActivityType.TRAIL_RUNNING,
    ("cycling", "indoor_cycling"): ActivityType.INDOOR_CYCLING,
    ("alpine_skiing", "backcountry"): ActivityType.SKI_TOURING,
    ("training", "strength_training"): ActivityType.STRENGTH,
    ("training", "hiit"): ActivityType.HIIT,
    ("training", "yoga"): ActivityType.YOGA,
    ("fitness_equipment", "indoor_rowing"): ActivityType.ROWING,
    ("fitness_equipment", "strength_training"): ActivityType.STRENGTH,
}


def activity_for(sport: Any, sub_sport: Any) -> ActivityType:
    """The activity of a FIT sport and sub-sport; anything unknown is 'other'."""
    return _SUB_SPORTS.get((sport, sub_sport)) or _SPORTS.get(sport, ActivityType.OTHER)


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, int | float) and value > 0 else None


def check_decode_time(started: float) -> None:
    """Give up on a file that took too long since ``started`` (``time.thread_time()``)."""
    if time.thread_time() - started > MAX_DECODE_SECONDS:
        raise ValidationFailedError(TOO_LARGE, reason="fit_too_large")


def measured_hr(value: float | None, limit: int) -> float | None:
    """The heart rate, or None (not measured) for a value no heart has: a loose strap."""
    return value if value is not None and 30 <= value <= limit else None


def heart_rates(avg: float | None, highest: float | None) -> tuple[float | None, float | None]:
    """A session's average and maximum heart rate as a workout can hold them."""
    avg, highest = measured_hr(avg, AVG_HR_LIMIT), measured_hr(highest, MAX_HR_LIMIT)
    if avg is not None and highest is not None:
        highest = max(avg, highest)
    return avg, highest


def _file_key(file_ids: Sequence[Mapping[str, Any]], data: bytes) -> str:
    """The watch's serial number and the file's creation time identify an activity even when it is
    exported again; files without them fall back to a hash of their content."""
    file_id = file_ids[0] if file_ids else {}
    serial, created = file_id.get("serial_number"), file_id.get("time_created")
    if isinstance(serial, int) and isinstance(created, datetime):
        return f"{serial}-{int(created.timestamp())}"
    return hashlib.sha256(data).hexdigest()[:40]


def workouts_from_fit(
    data: bytes, rejected: list[RejectedWorkout] | None = None
) -> list[ImportedWorkout]:
    """One workout per session of a FIT activity file. Uploading the same activity again
    updates it instead of adding it twice. Skipped sessions (without a start, or a transition of
    a few seconds) are added to ``rejected``."""
    rejected = rejected if rejected is not None else []
    stream = Stream.from_bytes_io(io.BytesIO(data))
    decoder = Decoder(stream)
    if not decoder.is_fit():
        raise FitUnreadableError(UNREADABLE)
    too_large = ValidationFailedError(TOO_LARGE, reason="fit_too_large")
    if data.count(b".FIT") > MAX_FIT_FILES:  # in every header; an empty file calls no listener
        raise too_large
    started = time.thread_time()
    seen: Counter[str] = Counter()

    def on_message(number: int, message: dict[Any, Any]) -> None:
        """Checks the limits and frees what is not used; the decoder returns what this raises."""
        check_decode_time(started)
        seen["all"] += 1
        seen["sessions"] += number == _SESSION
        seen["setup"] += number in _SETUP
        if seen["sessions"] > MAX_IMPORT_BATCH:
            raise ValidationFailedError(
                f"A FIT file can hold at most {MAX_IMPORT_BATCH} sessions.",
                reason="fit_too_many_sessions",
            )
        if seen["all"] > MAX_FIT_MESSAGES or seen["setup"] > MAX_FIT_SETUP_MESSAGES:
            raise too_large
        used = {k: v for k, v in message.items() if k in _KEPT_FIELDS.get(number, ())}
        message.clear()
        message.update(used)

    # Only sessions are used: skip the work that expands per-second records.
    messages, errors = decoder.read(
        expand_components=False,
        merge_heart_rates=False,
        mesg_listener=on_message,
        mesg_definition_listener=lambda _: check_decode_time(started),
    )
    if errors and isinstance(errors[0], ValidationFailedError):
        raise errors[0]
    if errors:
        raise FitUnreadableError(UNREADABLE)
    sessions = messages.get("session_mesgs", [])
    file_key = _file_key(messages.get("file_id_mesgs", []), data)
    workouts: list[ImportedWorkout] = []
    for index, session in enumerate(sessions):
        start = session.get("start_time")
        seconds = _number(session.get("total_timer_time") or session.get("total_elapsed_time"))
        if not isinstance(start, datetime) or start < EARLIEST:
            rejected.append(RejectedWorkout(index=index, reason=NO_START))
            continue
        minutes = round((seconds or 0) / 60, 1)
        if minutes <= 0:
            rejected.append(RejectedWorkout(index=index, reason=TOO_SHORT))
            continue
        avg_hr, max_hr = heart_rates(
            _number(session.get("avg_heart_rate")), _number(session.get("max_heart_rate"))
        )
        distance = _number(session.get("total_distance"))
        try:
            workouts.append(
                ImportedWorkout(
                    source=WorkoutSource.FIT_FILE,
                    external_id=f"{file_key}-{index}",
                    activity=activity_for(session.get("sport"), session.get("sub_sport")),
                    started_at=start if start.tzinfo else start.replace(tzinfo=UTC),
                    duration_min=minutes,
                    distance_km=round(distance / 1000, 2) if distance else None,
                    elevation_gain_m=_number(session.get("total_ascent")),
                    avg_hr=avg_hr,
                    max_hr=max_hr,
                    kcal=_number(session.get("total_calories")),
                )
            )
        except ValueError as exc:  # values outside what a workout can be
            raise ValidationFailedError(
                f"Session {index + 1} of the FIT file is not plausible.",
                reason="fit_implausible",
            ) from exc
    if not workouts:
        raise FitNoActivityError("The FIT file holds no activity (only activity files are read).")
    return workouts


def workouts_from_file(
    data: bytes, timezone: str = "UTC", rejected: list[RejectedWorkout] | None = None
) -> list[ImportedWorkout]:
    """Parse workouts from a FIT, GPX or TCX activity file; see ``workouts_from_gpx_tcx``."""
    if data.lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"<"):
        from buddy_coach.workouts.gpx_tcx import workouts_from_gpx_tcx

        return workouts_from_gpx_tcx(data, timezone, rejected)
    return workouts_from_fit(data, rejected)
