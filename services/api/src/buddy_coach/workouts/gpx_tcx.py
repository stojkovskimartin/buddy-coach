"""Workouts from GPX and TCX activity files exported by sports watches and apps.

Uses Python's streaming ``xml.parsers.expat`` with zero extra dependencies.
Null bytes and encodings that are no superset of ASCII (both bypass raw DTD scans) and DTD/entity
declarations are rejected before parsing. No tree is built and namespaces are not resolved; the
number of elements, the attributes of a tag, the different names, the depth and the text kept are
capped, so a 10 MB upload needs a few times its own size at most, and the processor time is limited.
"""

from __future__ import annotations

import hashlib
import math
import re
import time
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Literal, NamedTuple
from xml.parsers import expat
from zoneinfo import ZoneInfo

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.workouts.domain import MAX_IMPORT_BATCH, ActivityType, WorkoutSource
from buddy_coach.workouts.fit import (
    AVG_HR_LIMIT,
    EARLIEST,
    MAX_HR_LIMIT,
    NO_START,
    TOO_SHORT,
    UNREADABLE,
    FitNoActivityError,
    FitUnreadableError,
    check_decode_time,
    heart_rates,
    measured_hr,
)
from buddy_coach.workouts.schemas import ActivityFileWorkout, ImportedWorkout, RejectedWorkout

MAX_XML_ELEMENTS = 500_000
"""Caps the work even for hostile 10 MB files made of empty tags."""
MAX_TAG_ATTRIBUTES = 1000
"""The parser holds all attributes of a tag at once. Real files have fewer than 20."""
MAX_XML_NAMES = 1000
"""Different tags and attributes: the parser keeps every one until the end."""
MAX_XML_DEPTH = 100
MAX_TEXT = 200
"""Characters kept of an element's text; times, numbers and sports are shorter."""
XML_CHUNK = 64 * 1024

_XML_ENCODING = re.compile(rb"""\s*<\?xml[^>]*?\sencoding\s*=\s*["']([^"'>]*)["']""")
_ATTRIBUTE = re.compile(rb"""=\s*["']""")
_ASCII = bytes(range(128))

ELEVATION_THRESHOLD_M = 3.0
"""Hysteresis deadband so barometric/GPS jitter does not fabricate phantom climb."""

_EARTH_RADIUS_KM = 6371.0088

_ACTIVITY_KEYWORDS: tuple[tuple[str, ActivityType], ...] = (
    ("trail", ActivityType.TRAIL_RUNNING),
    ("virtual_ride", ActivityType.INDOOR_CYCLING),
    ("indoor_cycling", ActivityType.INDOOR_CYCLING),
    ("indoor cycling", ActivityType.INDOOR_CYCLING),
    ("spinning", ActivityType.INDOOR_CYCLING),
    ("ski_touring", ActivityType.SKI_TOURING),
    ("ski touring", ActivityType.SKI_TOURING),
    ("backcountry", ActivityType.SKI_TOURING),
    ("cross_country", ActivityType.CROSS_COUNTRY_SKIING),
    ("nordic", ActivityType.CROSS_COUNTRY_SKIING),
    ("alpine", ActivityType.ALPINE_SKIING),
    ("skiing", ActivityType.ALPINE_SKIING),
    ("running", ActivityType.RUNNING),
    ("run", ActivityType.RUNNING),
    ("biking", ActivityType.CYCLING),
    ("cycling", ActivityType.CYCLING),
    ("bike", ActivityType.CYCLING),
    ("ride", ActivityType.CYCLING),
    ("swimming", ActivityType.SWIMMING),
    ("swim", ActivityType.SWIMMING),
    ("walking", ActivityType.WALKING),
    ("walk", ActivityType.WALKING),
    ("hiking", ActivityType.HIKING),
    ("hike", ActivityType.HIKING),
    ("rowing", ActivityType.ROWING),
    ("row", ActivityType.ROWING),
    ("strength", ActivityType.STRENGTH),
    ("weight", ActivityType.STRENGTH),
    ("hiit", ActivityType.HIIT),
    ("climbing", ActivityType.CLIMBING),
    ("yoga", ActivityType.YOGA),
    ("soccer", ActivityType.TEAM_SPORT),
    ("football", ActivityType.TEAM_SPORT),
    ("basketball", ActivityType.TEAM_SPORT),
)


def _local(tag: str) -> str:
    return tag.rsplit(":", 1)[-1]


def _finite_float(text: str | None) -> float | None:
    if text is None:
        return None
    try:
        value = float(text.strip())
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def _positive(text: str | None) -> float | None:
    value = _finite_float(text)
    return value if value is not None and value > 0 else None


class _Moment(NamedTuple):
    """A time in the file: the instant, and the time as written, which names the activity (it
    stays the same when the athlete's time zone changes)."""

    at: datetime
    written: str


def _parse_time(text: str | None, local: ZoneInfo) -> _Moment | None:
    """A time without a zone is the athlete's local time: the first one in the hour that comes
    twice in autumn, moved on by an hour in the hour that spring leaves out."""
    if not text:
        return None
    raw = text.strip()
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
        at = (parsed if parsed.tzinfo else parsed.replace(tzinfo=local)).astimezone(UTC)
    except (ValueError, OverflowError):
        return None
    written = at if parsed.tzinfo else parsed
    return _Moment(at, written.isoformat()) if at >= EARLIEST else None


def _activity_for(raw: str | None) -> ActivityType:
    if not raw:
        return ActivityType.OTHER
    lowered = raw.strip().lower()
    for keyword, activity in _ACTIVITY_KEYWORDS:
        if keyword in lowered:
            return activity
    return ActivityType.OTHER


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * _EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


class _ElevationGain:
    """Accumulates positive elevation deltas with a hysteresis deadband."""

    def __init__(self) -> None:
        self._ref: float | None = None
        self.gain_m = 0.0

    def reset(self) -> None:
        self._ref = None

    def add(self, ele: float) -> None:
        if self._ref is None:
            self._ref = ele
            return
        delta = ele - self._ref
        if delta >= ELEVATION_THRESHOLD_M:
            self.gain_m += delta
            self._ref = ele
        elif delta <= -ELEVATION_THRESHOLD_M:
            self._ref = ele


def _check_safe_xml(data: bytes) -> None:
    # Null bytes catch UTF-16/UTF-32 payloads that would bypass raw ASCII DTD scans.
    if b"\x00" in data:
        raise FitUnreadableError(UNREADABLE)
    if declared := _XML_ENCODING.match(data.removeprefix(b"\xef\xbb\xbf")):
        # The scan below reads ASCII: refuse what the parser would read differently.
        try:
            same = _ASCII.decode(declared[1].decode("ascii")) == _ASCII.decode("ascii")
        except (LookupError, ValueError):
            same = False
        if not same:
            raise FitUnreadableError(UNREADABLE)
    lowered = data.lower()
    if b"<!doctype" in lowered or b"<!entity" in lowered:
        raise FitUnreadableError(UNREADABLE)
    if data.count(b"<") > 3 * MAX_XML_ELEMENTS:  # tags, end tags and comments; keeps the loop short
        raise FitUnreadableError(UNREADABLE)
    # A tag ends before the next "<", which no attribute value may contain.
    start = 0
    while (end := data.find(b"<", start)) >= 0 or start < len(data):
        end = end if end >= 0 else len(data)
        if data.count(b"=", start, end) > MAX_TAG_ATTRIBUTES:  # or just signs in a long text
            attributes = sum(1 for _ in _ATTRIBUTE.finditer(data, start, end))
            if attributes > MAX_TAG_ATTRIBUTES:
                raise FitUnreadableError(UNREADABLE)
        start = end + 1


def _build_workout(
    *,
    kind: Literal["gpx", "tcx"],
    index: int,
    sport: str | None,
    start: _Moment | None,
    duration_sec: float,
    distance_m: float,
    elevation_m: float,
    avg_hr: float | None,
    max_hr: float | None,
    kcal: float | None,
) -> ImportedWorkout | RejectedWorkout:
    """The workout of one track or activity, or why it is skipped. Its id comes from the start,
    the sport and the place in the file, so another export of it updates the stored one."""
    if start is None:
        return RejectedWorkout(index=index, reason=NO_START)
    duration_min = round(duration_sec / 60, 1)
    if duration_min <= 0:
        return RejectedWorkout(index=index, reason=TOO_SHORT)
    avg_hr, max_hr = heart_rates(avg_hr, max_hr)
    written = datetime.fromisoformat(start.written)
    name = f"{written.isoformat(timespec='seconds')}|{(sport or '').strip().lower()}"
    key = hashlib.sha256(name.encode()).hexdigest()
    try:
        return ActivityFileWorkout(
            source=WorkoutSource.FIT_FILE,
            external_id=f"{kind}-{key[:32]}-{index}",
            former_id_like=f"{kind}-{'_' * 40}-{index}",
            former_start=start.at if written.tzinfo else written.replace(tzinfo=UTC),
            activity=_activity_for(sport),
            started_at=start.at,
            duration_min=duration_min,
            distance_km=round(distance_m / 1000, 2) if distance_m > 0 else None,
            elevation_gain_m=round(elevation_m, 1) if elevation_m > 0 else None,
            avg_hr=round(avg_hr, 1) if avg_hr is not None else None,
            max_hr=round(max_hr, 1) if max_hr is not None else None,
            kcal=round(kcal, 1) if kcal is not None else None,
        )
    except ValueError as exc:
        raise ValidationFailedError(
            f"Session {index + 1} of the file is not plausible.",
            reason="fit_implausible",
        ) from exc


def _check_batch_limit(count: int) -> None:
    if count > MAX_IMPORT_BATCH:
        raise ValidationFailedError(
            f"A file can hold at most {MAX_IMPORT_BATCH} sessions.",
            reason="fit_too_many_sessions",
        )


class _Element:
    """A tag as written (``ns3:TPX``), its attributes and the text before its first child."""

    __slots__ = ("attrib", "tag", "text")

    def __init__(self, tag: str, attrib: dict[str, str]) -> None:
        self.tag = tag
        self.attrib = attrib
        self.text = ""


def _elements(data: bytes) -> Iterator[tuple[Literal["start", "end"], _Element]]:
    """The start and end of every element. ``_check_safe_xml`` must have passed.

    Reads with Expat itself: no tree is built, a long text is not kept, and namespaces are not
    resolved, so a long namespace address is not copied into every tag."""
    started = time.thread_time()
    names: set[str] = set()
    path: list[_Element] = []
    found: list[tuple[Literal["start", "end"], _Element]] = []
    count = 0
    reading: _Element | None = None  # whose text comes next

    def start(tag: str, attrib: dict[str, str]) -> None:
        nonlocal count, reading
        count += 1
        names.add(tag)
        names.update(attrib)
        reading = _Element(tag, attrib)
        path.append(reading)
        if count > MAX_XML_ELEMENTS or len(names) > MAX_XML_NAMES or len(path) > MAX_XML_DEPTH:
            raise FitUnreadableError(UNREADABLE)
        found.append(("start", reading))

    def end(_: str) -> None:
        nonlocal reading
        reading = None
        found.append(("end", path.pop()))

    def text(piece: str) -> None:
        if reading is not None and len(reading.text) < MAX_TEXT:
            reading.text += piece[:MAX_TEXT]

    parser = expat.ParserCreate()
    parser.buffer_text = True  # one call per text, not one per line
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = text
    for position in range(0, len(data) + 1, XML_CHUNK):
        chunk = data[position : position + XML_CHUNK]
        parser.Parse(chunk, position + XML_CHUNK > len(data))
        yield from found
        found.clear()
        check_decode_time(started)


def _parse_gpx(data: bytes, local: ZoneInfo) -> list[ImportedWorkout | RejectedWorkout]:
    sessions: list[ImportedWorkout | RejectedWorkout] = []
    trk_count = 0
    in_trk = False
    in_seg = False
    trk_type: str | None = None
    first_start: _Moment | None = None
    total_sec = 0.0
    total_dist_km = 0.0
    elevation = _ElevationGain()
    hr_sum = 0.0
    hr_count = 0
    max_hr: float | None = None
    seg_first_time: _Moment | None = None
    seg_last_time: _Moment | None = None
    prev_point: tuple[float, float] | None = None

    for event, elem in _elements(data):
        if event == "start":
            name = _local(elem.tag)
            if name == "trk":
                trk_count += 1
                _check_batch_limit(trk_count)
                in_trk = True
                trk_type = None
                first_start = None
                total_sec = 0.0
                total_dist_km = 0.0
                elevation = _ElevationGain()
                hr_sum = 0.0
                hr_count = 0
                max_hr = None
            elif name == "trkseg" and in_trk:
                in_seg = True
                seg_first_time = None
                seg_last_time = None
                prev_point = None
                elevation.reset()
            continue

        name = _local(elem.tag)
        if name == "type" and in_trk and not in_seg and elem.text:
            trk_type = elem.text
        elif name == "trkpt" and in_seg:
            lat = _finite_float(elem.attrib.get("lat"))
            lon = _finite_float(elem.attrib.get("lon"))
            if lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
                if prev_point is not None:
                    total_dist_km += _haversine_km(prev_point[0], prev_point[1], lat, lon)
                prev_point = (lat, lon)
        elif in_seg:
            lower = name.lower()
            if name == "time":
                ts = _parse_time(elem.text, local)
                if ts is not None:
                    if first_start is None or ts < first_start:
                        first_start = ts
                    if seg_first_time is None:
                        seg_first_time = ts
                        seg_last_time = ts
                    elif seg_last_time is None or ts > seg_last_time:
                        seg_last_time = ts
            elif name == "ele":
                ele = _finite_float(elem.text)
                if ele is not None:
                    elevation.add(ele)
            elif lower in {"hr", "heartrate"}:
                hr = measured_hr(_finite_float(elem.text), MAX_HR_LIMIT)
                if hr is not None:
                    hr_sum += hr
                    hr_count += 1
                    max_hr = hr if max_hr is None else max(max_hr, hr)
            elif name == "trkseg":
                if seg_first_time is not None and seg_last_time is not None:
                    dt = (seg_last_time.at - seg_first_time.at).total_seconds()
                    if dt > 0:
                        total_sec += dt
                in_seg = False
        elif name == "trk" and in_trk:
            in_trk = False
            sessions.append(
                _build_workout(
                    kind="gpx",
                    index=trk_count - 1,
                    sport=trk_type,
                    start=first_start,
                    duration_sec=total_sec,
                    distance_m=total_dist_km * 1000,
                    elevation_m=elevation.gain_m,
                    avg_hr=hr_sum / hr_count if hr_count else None,
                    max_hr=max_hr,
                    kcal=None,
                )
            )
    return sessions


def _parse_tcx(data: bytes, local: ZoneInfo) -> list[ImportedWorkout | RejectedWorkout]:
    sessions: list[ImportedWorkout | RejectedWorkout] = []
    act_count = 0
    in_act = False
    in_lap = False
    in_track = False
    in_tp = False
    in_lap_avg_hr = False
    in_lap_max_hr = False
    in_tp_hr = False
    act_sport: str | None = None
    lap_start: _Moment | None = None
    act_id_time: _Moment | None = None
    tp_first_time: _Moment | None = None
    total_sec = 0.0
    total_dist_m = 0.0
    total_kcal = 0.0
    has_kcal = False
    lap_time = 0.0
    lap_avg_hr: float | None = None
    weighted_hr_sum = 0.0
    weighted_hr_time = 0.0
    lap_max_hr: float | None = None
    tp_hr_sum = 0.0
    tp_hr_count = 0
    tp_max_hr: float | None = None
    elevation = _ElevationGain()

    for event, elem in _elements(data):
        if event == "start":
            name = _local(elem.tag)
            if name == "Activity":
                act_count += 1
                _check_batch_limit(act_count)
                in_act = True
                act_sport = elem.attrib.get("Sport")
                lap_start = None
                act_id_time = None
                tp_first_time = None
                total_sec = 0.0
                total_dist_m = 0.0
                total_kcal = 0.0
                has_kcal = False
                weighted_hr_sum = 0.0
                weighted_hr_time = 0.0
                lap_max_hr = None
                tp_hr_sum = 0.0
                tp_hr_count = 0
                tp_max_hr = None
                elevation = _ElevationGain()
            elif name == "Lap" and in_act:
                in_lap = True
                lap_time = 0.0
                lap_avg_hr = None
                ts = _parse_time(elem.attrib.get("StartTime"), local)
                if ts is not None and (lap_start is None or ts < lap_start):
                    lap_start = ts
            elif name == "Track" and in_lap:
                in_track = True
                elevation.reset()
            elif name == "Trackpoint" and in_track:
                in_tp = True
            elif name == "AverageHeartRateBpm" and in_lap and not in_tp:
                in_lap_avg_hr = True
            elif name == "MaximumHeartRateBpm" and in_lap and not in_tp:
                in_lap_max_hr = True
            elif name == "HeartRateBpm" and in_tp:
                in_tp_hr = True
            continue

        name = _local(elem.tag)
        if name == "Id" and in_act and not in_lap and act_id_time is None:
            act_id_time = _parse_time(elem.text, local)
        elif in_tp:
            if name == "Time":
                ts = _parse_time(elem.text, local)
                if ts is not None and (tp_first_time is None or ts < tp_first_time):
                    tp_first_time = ts
            elif name == "AltitudeMeters":
                alt = _finite_float(elem.text)
                if alt is not None:
                    elevation.add(alt)
            elif name == "Value" and in_tp_hr:
                hr = measured_hr(_finite_float(elem.text), MAX_HR_LIMIT)
                if hr is not None:
                    tp_hr_sum += hr
                    tp_hr_count += 1
                    tp_max_hr = hr if tp_max_hr is None else max(tp_max_hr, hr)
            elif name == "HeartRateBpm":
                in_tp_hr = False
            elif name == "Trackpoint":
                in_tp = False
        elif in_track and name == "Track":
            in_track = False
        elif in_lap:
            if name == "TotalTimeSeconds":
                sec = _positive(elem.text)
                if sec is not None:
                    lap_time = sec
                    total_sec += sec
            elif name == "DistanceMeters":
                dist = _positive(elem.text)
                if dist is not None:
                    total_dist_m += dist
            elif name == "Calories":
                cal = _positive(elem.text)
                if cal is not None:
                    total_kcal += cal
                    has_kcal = True
            elif name == "Value" and in_lap_avg_hr:
                lap_avg_hr = measured_hr(_finite_float(elem.text), AVG_HR_LIMIT)
            elif name == "Value" and in_lap_max_hr:
                hr = measured_hr(_finite_float(elem.text), MAX_HR_LIMIT)
                if hr is not None:
                    lap_max_hr = hr if lap_max_hr is None else max(lap_max_hr, hr)
            elif name == "AverageHeartRateBpm":
                in_lap_avg_hr = False
            elif name == "MaximumHeartRateBpm":
                in_lap_max_hr = False
            elif name == "Lap":
                if lap_avg_hr is not None and lap_time > 0:
                    weighted_hr_sum += lap_avg_hr * lap_time
                    weighted_hr_time += lap_time
                in_lap = False
        elif name == "Activity" and in_act:
            in_act = False
            avg_hr = (
                weighted_hr_sum / weighted_hr_time
                if weighted_hr_time > 0
                else (tp_hr_sum / tp_hr_count if tp_hr_count > 0 else None)
            )
            sessions.append(
                _build_workout(
                    kind="tcx",
                    index=act_count - 1,
                    sport=act_sport,
                    start=lap_start or act_id_time or tp_first_time,
                    duration_sec=total_sec,
                    distance_m=total_dist_m,
                    elevation_m=elevation.gain_m,
                    avg_hr=avg_hr,
                    max_hr=lap_max_hr if lap_max_hr is not None else tp_max_hr,
                    kcal=total_kcal if has_kcal else None,
                )
            )
    return sessions


def workouts_from_gpx_tcx(
    data: bytes, timezone: str = "UTC", rejected: list[RejectedWorkout] | None = None
) -> list[ImportedWorkout]:
    """Parse one workout per track (GPX) or activity (TCX) from safe XML bytes. Times without a
    zone are read in ``timezone``; skipped sessions are added to ``rejected``."""
    _check_safe_xml(data)
    local = ZoneInfo(timezone)
    try:
        try:
            root_name = _local(next(_elements(data))[1].tag)
        except (LookupError, ValueError) as exc:  # an encoding the parser does not know
            raise FitUnreadableError(UNREADABLE) from exc
        if root_name == "gpx":
            sessions = _parse_gpx(data, local)
        elif root_name == "TrainingCenterDatabase":
            sessions = _parse_tcx(data, local)
        else:
            raise FitUnreadableError(UNREADABLE)
    except expat.ExpatError as exc:
        raise FitUnreadableError(UNREADABLE) from exc
    workouts = [s for s in sessions if isinstance(s, ImportedWorkout)]
    if rejected is not None:
        rejected.extend(s for s in sessions if isinstance(s, RejectedWorkout))
    if not workouts:
        raise FitNoActivityError("The file holds no activity (only activity files are read).")
    return workouts
