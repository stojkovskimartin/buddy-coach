"""Rules for device sleep and recovery values, free of frameworks (ADR-0026).

A device's nights become one set of day values per source. A night belongs to the day of waking,
in the athlete's time zone. Implausible values are left out, never corrected.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from enum import StrEnum

from buddy_coach.core.clock import local_date

KEEP_DAYS = 30
"""Day values serve only the check-in (at most 7 days late): older ones are deleted."""
MAX_IMPORT_BATCH = 100
FUTURE_TOLERANCE = timedelta(hours=1)
"""Clocks drift a little; anything further ahead is a wrong date."""

SLEEP_MIN = (60, 16 * 60)
HRV_MS = (5.0, 300.0)
RESTING_HR = (25.0, 120.0)
"""Plausible day values; the upper ends stay within what a check-in accepts."""
SAME_NIGHT_GAP = timedelta(hours=2)
"""Sleep going on within this gap is the same night (up in between, or dozed off before bed);
with a longer gap it is a nap."""


class RecoverySource(StrEnum):
    """Devices and accounts that bring sleep and recovery values."""

    WHOOP = "whoop"
    POLAR = "polar"
    WITHINGS = "withings"
    APPLE_HEALTH = "apple_health"
    HEALTH_CONNECT = "health_connect"


class HrvMethod(StrEnum):
    """How heart rate variability is computed. The two are different numbers for the same night
    and are never compared with each other."""

    RMSSD = "rmssd"
    SDNN = "sdnn"


HRV_METHOD: dict[RecoverySource, HrvMethod] = {
    RecoverySource.WHOOP: HrvMethod.RMSSD,
    RecoverySource.POLAR: HrvMethod.RMSSD,
    RecoverySource.HEALTH_CONNECT: HrvMethod.RMSSD,
    RecoverySource.APPLE_HEALTH: HrvMethod.SDNN,
}
"""The method of each source that offers HRV (Withings: none is read)."""

PHONE_SOURCES = frozenset({RecoverySource.APPLE_HEALTH, RecoverySource.HEALTH_CONNECT})

SOURCE_ORDER = tuple(RecoverySource)
"""Which source fills a check-in value when several have the day: accounts read directly before
the phone's stores, which may hold copies of the same nights."""


@dataclass(frozen=True, slots=True)
class Night:
    """One sleep (or one measurement without a sleep: ``sleep_min`` None) as a device gives it."""

    ended_at: datetime
    started_at: datetime | None = None
    sleep_min: float | None = None
    hrv_ms: float | None = None
    resting_hr: float | None = None

    @property
    def start(self) -> datetime:
        """When it began; without a start, as long before the end as was slept."""
        return self.started_at or self.ended_at - timedelta(minutes=self.sleep_min or 0)


@dataclass(frozen=True, slots=True)
class DayValues:
    """What one source says about one day."""

    sleep_min: int | None = None
    hrv_ms: float | None = None
    resting_hr: float | None = None


@dataclass(frozen=True, slots=True)
class Reading:
    """A value as the check-in shows it, and where it comes from."""

    value: float
    source: RecoverySource


@dataclass(frozen=True, slots=True)
class DeviceDay:
    """The values offered for one check-in; None where no device has one."""

    sleep_hours: Reading | None = None
    hrv_ms: Reading | None = None
    resting_hr: Reading | None = None


def _within(value: float | None, limits: tuple[float, float]) -> float | None:
    return value if value is not None and limits[0] <= value <= limits[1] else None


def _usable(night: Night, now: datetime) -> Night | None:
    """The night without its implausible values; None when nothing is left or it is dated in the
    future or before the values kept."""
    if not now - timedelta(days=KEEP_DAYS) <= night.ended_at <= now + FUTURE_TOLERANCE:
        return None
    slept = night.sleep_min
    if slept is not None:
        in_bed = (night.ended_at - night.start).total_seconds() / 60
        # A part of a night may be short; the whole night is checked after the parts are added.
        if not 0 < slept <= min(in_bed + 1, SLEEP_MIN[1]):
            slept = None
    night = replace(
        night,
        sleep_min=slept,
        hrv_ms=_within(night.hrv_ms, HRV_MS),
        resting_hr=_within(night.resting_hr, RESTING_HR),
    )
    return None if (slept, night.hrv_ms, night.resting_hr) == (None, None, None) else night


def _nights(sleeps: Iterable[Night]) -> list[list[Night]]:
    """Sleeps grouped into nights: overlapping, or going on within ``SAME_NIGHT_GAP``."""
    groups: list[list[Night]] = []
    end = None
    for sleep in sorted(sleeps, key=lambda n: n.start):
        if end is not None and sleep.start - end <= SAME_NIGHT_GAP:
            groups[-1].append(sleep)
            end = max(end, sleep.ended_at)
        else:
            groups.append([sleep])
            end = sleep.ended_at
    return groups


def _parts(night: list[Night]) -> list[Night]:
    """The parts of a night that count, longest first: of two recordings of the same time (a
    watch and a mat), only the longer one."""
    kept: list[Night] = []
    for sleep in sorted(night, key=lambda n: n.sleep_min or 0, reverse=True):
        if all(sleep.start >= k.ended_at or sleep.ended_at <= k.start for k in kept):
            kept.append(sleep)
    return kept


def day_values(
    nights: Sequence[Night], timezone: str | None, now: datetime
) -> tuple[dict[date, DayValues], int]:
    """One set of values per day of waking, and how many records were unusable.

    A day's night is its longest one; a nap counts only when the night's sleep is within
    ``SAME_NIGHT_GAP`` of it. Its HRV and resting heart rate
    come from the longest part that has them, else from measurements without a sleep that day.
    """
    usable = [n for night in nights if (n := _usable(night, now)) is not None]
    longest: dict[date, tuple[float, list[Night]]] = {}
    for group in _nights(n for n in usable if n.sleep_min is not None):
        parts = _parts(group)
        slept = sum(p.sleep_min or 0 for p in parts)
        if _within(slept, SLEEP_MIN) is None:
            continue
        day = local_date(max(p.ended_at for p in parts), timezone)
        if day not in longest or slept > longest[day][0]:
            longest[day] = (slept, parts)
    alone: dict[date, list[Night]] = {}
    for n in sorted((n for n in usable if n.sleep_min is None), key=lambda n: n.ended_at):
        alone.setdefault(local_date(n.ended_at, timezone), []).append(n)
    days: dict[date, DayValues] = {}
    for day in longest.keys() | alone.keys():
        total, parts = longest.get(day, (None, []))
        order = [*parts, *alone.get(day, [])]
        days[day] = DayValues(
            sleep_min=None if total is None else round(total),
            hrv_ms=next((round(n.hrv_ms, 1) for n in order if n.hrv_ms is not None), None),
            resting_hr=next(
                (round(n.resting_hr, 1) for n in order if n.resting_hr is not None), None
            ),
        )
    return days, len(nights) - len(usable)


def device_day(days: Mapping[RecoverySource, DayValues]) -> DeviceDay:
    """The values offered for a check-in, each from the first source in ``SOURCE_ORDER`` that
    has it, rounded as the form shows them."""

    def first(pick: str, scale: float = 1, digits: int = 0) -> Reading | None:
        for source in SOURCE_ORDER:
            value = getattr(days.get(source), pick, None)
            if value is not None:
                return Reading(float(round(value / scale, digits)), source)
        return None

    return DeviceDay(
        sleep_hours=first("sleep_min", 60, 1),
        hrv_ms=first("hrv_ms"),
        resting_hr=first("resting_hr"),
    )
