"""Workouts from GPX and TCX activity files exported by sports watches and apps.

Uses Python's streaming ``xml.etree.ElementTree.iterparse`` with zero extra dependencies.
Null bytes (UTF-16/UTF-32 BOM bypass of raw DTD scans) and DTD/entity declarations are rejected
before parsing, and total XML elements are capped to bound memory and CPU on 10 MB uploads.
"""

from __future__ import annotations

import hashlib
import io
import math
import xml.etree.ElementTree as ET
from collections.abc import Iterator, Sequence
from datetime import UTC, datetime
from typing import Literal

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.workouts.domain import MAX_IMPORT_BATCH, ActivityType, WorkoutSource
from buddy_coach.workouts.fit import EARLIEST, UNREADABLE, FitNoActivityError, FitUnreadableError
from buddy_coach.workouts.schemas import ImportedWorkout

MAX_XML_ELEMENTS = 500_000
"""Caps DOM work even for hostile 10 MB files made of empty tags."""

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
    return tag.rsplit("}", 1)[-1]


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


def _parse_time(text: str | None) -> datetime | None:
    if not text:
        return None
    raw = text.strip()
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    aware = parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    return aware if aware >= EARLIEST else None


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
    lowered = data.lower()
    if b"<!doctype" in lowered or b"<!entity" in lowered:
        raise FitUnreadableError(UNREADABLE)


def _build_workout(
    *,
    external_id: str,
    index: int,
    activity: ActivityType,
    started_at: datetime,
    duration_sec: float,
    distance_m: float,
    elevation_m: float,
    avg_hr: float | None,
    max_hr: float | None,
    kcal: float | None,
) -> ImportedWorkout | None:
    duration_min = round(duration_sec / 60, 1)
    if duration_min <= 0:
        return None
    if avg_hr is not None and max_hr is not None and max_hr < avg_hr:
        max_hr = avg_hr
    try:
        return ImportedWorkout(
            source=WorkoutSource.FIT_FILE,
            external_id=external_id,
            activity=activity,
            started_at=started_at,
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


def _safe_iterparse(
    data: bytes, events: Sequence[Literal["start", "end"]]
) -> Iterator[tuple[str, ET.Element]]:
    # `_check_safe_xml` rejects null bytes (UTF-16/32 BOM bypass), DOCTYPE and ENTITY before
    # Expat runs; streaming with `elem.clear()` and MAX_XML_ELEMENTS bounds memory and CPU.
    return ET.iterparse(io.BytesIO(data), events=events)  # noqa: S314


def _parse_gpx(data: bytes, file_hash: str) -> list[ImportedWorkout]:
    workouts: list[ImportedWorkout] = []
    trk_count = 0
    in_trk = False
    in_seg = False
    trk_type: str | None = None
    first_start: datetime | None = None
    total_sec = 0.0
    total_dist_km = 0.0
    elevation = _ElevationGain()
    hr_sum = 0.0
    hr_count = 0
    max_hr: float | None = None
    seg_first_time: datetime | None = None
    seg_last_time: datetime | None = None
    prev_point: tuple[float, float] | None = None
    elements = 0

    for event, elem in _safe_iterparse(data, events=("start", "end")):
        if event == "start":
            elements += 1
            if elements > MAX_XML_ELEMENTS:
                raise FitUnreadableError(UNREADABLE)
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
            elem.clear()
        elif in_seg:
            lower = name.lower()
            if name == "time":
                ts = _parse_time(elem.text)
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
                hr = _positive(elem.text)
                if hr is not None:
                    hr_sum += hr
                    hr_count += 1
                    max_hr = hr if max_hr is None else max(max_hr, hr)
            elif name == "trkseg":
                if seg_first_time is not None and seg_last_time is not None:
                    dt = (seg_last_time - seg_first_time).total_seconds()
                    if dt > 0:
                        total_sec += dt
                in_seg = False
                elem.clear()
        elif name == "trk" and in_trk:
            in_trk = False
            if first_start is not None:
                avg_hr = hr_sum / hr_count if hr_count else None
                workout = _build_workout(
                    external_id=f"gpx-{file_hash}-{trk_count - 1}",
                    index=trk_count - 1,
                    activity=_activity_for(trk_type),
                    started_at=first_start,
                    duration_sec=total_sec,
                    distance_m=total_dist_km * 1000,
                    elevation_m=elevation.gain_m,
                    avg_hr=avg_hr,
                    max_hr=max_hr,
                    kcal=None,
                )
                if workout is not None:
                    workouts.append(workout)
            elem.clear()
    return workouts


def _parse_tcx(data: bytes, file_hash: str) -> list[ImportedWorkout]:
    workouts: list[ImportedWorkout] = []
    act_count = 0
    in_act = False
    in_lap = False
    in_track = False
    in_tp = False
    in_lap_avg_hr = False
    in_lap_max_hr = False
    in_tp_hr = False
    act_sport: str | None = None
    lap_start: datetime | None = None
    act_id_time: datetime | None = None
    tp_first_time: datetime | None = None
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
    elements = 0

    for event, elem in _safe_iterparse(data, events=("start", "end")):
        if event == "start":
            elements += 1
            if elements > MAX_XML_ELEMENTS:
                raise FitUnreadableError(UNREADABLE)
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
                ts = _parse_time(elem.attrib.get("StartTime"))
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
            act_id_time = _parse_time(elem.text)
        elif in_tp:
            if name == "Time":
                ts = _parse_time(elem.text)
                if ts is not None and (tp_first_time is None or ts < tp_first_time):
                    tp_first_time = ts
            elif name == "AltitudeMeters":
                alt = _finite_float(elem.text)
                if alt is not None:
                    elevation.add(alt)
            elif name == "Value" and in_tp_hr:
                hr = _positive(elem.text)
                if hr is not None:
                    tp_hr_sum += hr
                    tp_hr_count += 1
                    tp_max_hr = hr if tp_max_hr is None else max(tp_max_hr, hr)
            elif name == "HeartRateBpm":
                in_tp_hr = False
            elif name == "Trackpoint":
                in_tp = False
                elem.clear()
        elif in_track and name == "Track":
            in_track = False
            elem.clear()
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
                lap_avg_hr = _positive(elem.text)
            elif name == "Value" and in_lap_max_hr:
                hr = _positive(elem.text)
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
                elem.clear()
        elif name == "Activity" and in_act:
            in_act = False
            started_at = lap_start or act_id_time or tp_first_time
            if started_at is not None:
                avg_hr = (
                    weighted_hr_sum / weighted_hr_time
                    if weighted_hr_time > 0
                    else (tp_hr_sum / tp_hr_count if tp_hr_count > 0 else None)
                )
                max_hr = lap_max_hr if lap_max_hr is not None else tp_max_hr
                workout = _build_workout(
                    external_id=f"tcx-{file_hash}-{act_count - 1}",
                    index=act_count - 1,
                    activity=_activity_for(act_sport),
                    started_at=started_at,
                    duration_sec=total_sec,
                    distance_m=total_dist_m,
                    elevation_m=elevation.gain_m,
                    avg_hr=avg_hr,
                    max_hr=max_hr,
                    kcal=total_kcal if has_kcal else None,
                )
                if workout is not None:
                    workouts.append(workout)
            elem.clear()
    return workouts


def workouts_from_gpx_tcx(data: bytes) -> list[ImportedWorkout]:
    """Parse one workout per track (GPX) or activity (TCX) from safe XML bytes."""
    _check_safe_xml(data)
    file_hash = hashlib.sha256(data).hexdigest()[:40]
    try:
        root_name: str | None = None
        for _, elem in _safe_iterparse(data, events=("start",)):
            root_name = _local(elem.tag)
            break
        if root_name == "gpx":
            workouts = _parse_gpx(data, file_hash)
        elif root_name == "TrainingCenterDatabase":
            workouts = _parse_tcx(data, file_hash)
        else:
            raise FitUnreadableError(UNREADABLE)
    except ET.ParseError as exc:
        raise FitUnreadableError(UNREADABLE) from exc
    if not workouts:
        raise FitNoActivityError("The file holds no activity (only activity files are read).")
    return workouts
