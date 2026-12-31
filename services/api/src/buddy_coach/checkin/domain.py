"""Rules of the daily check-in, free of frameworks.

A check-in belongs to the athlete's local calendar day. It can be entered for today or, if
forgotten, for up to ``MAX_LATE_DAYS`` days back; never for the future.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from enum import StrEnum
from statistics import fmean

from buddy_coach.core.errors import ValidationFailedError
from buddy_coach.recovery.domain import HRV_METHOD, DeviceDay, HrvMethod, Reading, RecoverySource
from buddy_coach.science.training import Readiness, ReadinessInputs, readiness

MAX_LATE_DAYS = 7
BASELINE_DAYS = 14
"""Device baselines look at most this many days back."""
BASELINE_VALUES = 7
"""The baseline is the seven most recent earlier values in that window."""
MIN_HRV_VALUES = 7
"""The HRV engine needs seven values for a stable spread (see science.training)."""
MIN_RESTING_HR_VALUES = 3
"""Resting heart rate is compared with an average, which three values already make useful."""
MAX_RANGE_DAYS = 92


class ValueSource(StrEnum):
    """The device a check-in value was taken from: a ``RecoverySource``, or a device whose name
    is not known (an older app did not say, or named one the athlete never had)."""

    WHOOP = "whoop"
    POLAR = "polar"
    WITHINGS = "withings"
    APPLE_HEALTH = "apple_health"
    HEALTH_CONNECT = "health_connect"
    DEVICE = "device"


class HeartValue(StrEnum):
    """The heart values that are compared with a baseline."""

    HRV = "hrv_ms"
    RESTING_HR = "resting_hr"


@dataclass(frozen=True, slots=True)
class CheckinValues:
    """What the athlete reported for one day. Self-reports use 1 (bad) to 5 (great). A source
    says which device a value was taken from; None means typed in."""

    sleep_quality: int
    soreness: int  # 1 = very sore, 5 = not sore at all
    mood: int
    sleep_hours: float | None = None
    hrv_ms: float | None = None
    resting_hr: float | None = None
    pain: bool = False
    sleep_hours_source: ValueSource | None = None
    hrv_source: ValueSource | None = None
    hrv_method: HrvMethod | None = None
    resting_hr_source: ValueSource | None = None


def with_sources(
    values: CheckinValues,
    sent: Collection[str],
    stored: CheckinValues | None,
    device: DeviceDay,
    known: Collection[str],
) -> CheckinValues:
    """The check-in to save, with where each measured value comes from.

    ``values`` carries the sources the client showed; it is believed when it names a source the
    athlete has had (``known``), else the value counts as from some device. A value without a
    named source is still a device's when it equals the device's or the stored one, or when the
    client says nothing about sources although the athlete has devices: device values are kept
    from the coach's model, so in doubt a value is never called typed in.

    HRV or resting heart rate that were not ``sent`` keep what is stored: a client without these
    fields (the phone app) must not erase them. Sleep hours not sent are cleared, as both apps do.
    """
    old = stored or CheckinValues(1, 1, 1)
    if "hrv_ms" not in sent:
        values = replace(values, hrv_ms=old.hrv_ms, hrv_source=None)
    if "resting_hr" not in sent:
        values = replace(values, resting_hr=old.resting_hr, resting_hr_source=None)

    def source(
        name: str,
        value: float | None,
        shown: ValueSource | None,
        reading: Reading | None,
        old_value: float | None,
        old_source: ValueSource | None,
        possible: Collection[str] = known,
    ) -> ValueSource | None:
        if value is None:
            return None
        if shown is not None:
            return shown if shown in possible else ValueSource.DEVICE
        if reading is not None and value == reading.value:
            return ValueSource(reading.source.value)
        if value == old_value:
            return old_source
        return ValueSource.DEVICE if name not in sent and known else None

    hrv_source = source(
        "hrv_source",
        values.hrv_ms,
        values.hrv_source,
        device.hrv_ms,
        old.hrv_ms,
        old.hrv_source,
        {s for s in known if s in HRV_METHOD},
    )
    return replace(
        values,
        sleep_hours_source=source(
            "sleep_hours_source",
            values.sleep_hours,
            values.sleep_hours_source,
            device.sleep_hours,
            old.sleep_hours,
            old.sleep_hours_source,
        ),
        hrv_source=hrv_source,
        hrv_method=_method(replace(values, hrv_source=hrv_source), old, device),
        resting_hr_source=source(
            "resting_hr_source",
            values.resting_hr,
            values.resting_hr_source,
            device.resting_hr,
            old.resting_hr,
            old.resting_hr_source,
        ),
    )


def _method(values: CheckinValues, old: CheckinValues, device: DeviceDay) -> HrvMethod | None:
    """How the HRV value was computed. An unchanged one keeps its method. A typed value corrects
    what the athlete sees, so it is on the offered value's scale; else RMSSD, which the API has
    always asked for."""
    if values.hrv_ms is None:
        return None
    if (values.hrv_ms, values.hrv_source) == (old.hrv_ms, old.hrv_source) and old.hrv_method:
        return old.hrv_method
    for source in (values.hrv_source, device.hrv_ms.source if device.hrv_ms else None):
        if source in HRV_METHOD:
            return HRV_METHOD[RecoverySource(source)]
    return old.hrv_method or HrvMethod.RMSSD


def validate_day(day: date, today: date) -> None:
    """A check-in is for today or a recent day, never for the future."""
    if day > today:
        raise ValidationFailedError(
            "A check-in cannot be for a future day.", reason="checkin_in_future"
        )
    if day < today - timedelta(days=MAX_LATE_DAYS):
        raise ValidationFailedError(
            f"A check-in can be entered at most {MAX_LATE_DAYS} days late.",
            reason="checkin_too_late",
        )


def validate_range(start: date, end: date) -> None:
    """History queries are bounded so one request never loads years of data."""
    if end < start:
        raise ValidationFailedError(f"The range ends ({end}) before it starts ({start}).")
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise ValidationFailedError(f"At most {MAX_RANGE_DAYS} days per request.")


def _baseline(values: Sequence[float | None], minimum: int) -> list[float]:
    present = [v for v in values if v is not None][:BASELINE_VALUES]
    return present if len(present) >= minimum else []


def resting_hr_baseline_on(
    on: date, previous: Sequence[tuple[date, float | None, ValueSource | None]]
) -> float | None:
    """Mean resting HR from the most recent check-ins up to and including ``on`` within
    ``BASELINE_DAYS`` (at most ``BASELINE_VALUES`` values, at least ``MIN_RESTING_HR_VALUES``).

    Values of different sources are never averaged (ADR-0026): the most recently used source
    with enough values counts, so after a change of watch the old one's average stays until the
    new one has enough."""
    window = sorted(
        (
            (d, v, s)
            for d, v, s in previous
            if v is not None and 0 <= (on - d).days <= BASELINE_DAYS
        ),
        key=lambda item: item[0],
        reverse=True,
    )
    for source in dict.fromkeys(s for _, _, s in window):
        present = _baseline([v for _, v, s in window if s == source], MIN_RESTING_HR_VALUES)
        if present:
            return fmean(present)
    return None


def readiness_for(
    day: date, values: CheckinValues, previous: Sequence[tuple[date, CheckinValues]]
) -> Readiness:
    """Readiness of ``day`` from its ``values`` and earlier check-ins (any order).

    Only the ``BASELINE_DAYS`` days before ``day`` form the device baselines; HRV and resting
    heart rate only count when such a baseline exists. A value is compared only with values from
    the same source, and HRV only with the same method (RMSSD, SDNN): other devices measure
    differently. Readiness is computed when read, so a check-in entered late can change the
    readiness shown for the days after it.
    """
    window = sorted(
        ((d, v) for d, v in previous if 0 < (day - d).days <= BASELINE_DAYS),
        key=lambda item: item[0],
        reverse=True,
    )
    earlier = [v for _, v in window]
    hrv_series = (values.hrv_source, values.hrv_method)
    hrv_baseline = _baseline(
        [c.hrv_ms for c in earlier if (c.hrv_source, c.hrv_method) == hrv_series],
        MIN_HRV_VALUES,
    )
    rhr_baseline = _baseline(
        [c.resting_hr for c in earlier if c.resting_hr_source == values.resting_hr_source],
        MIN_RESTING_HR_VALUES,
    )
    return readiness(
        ReadinessInputs(
            sleep_quality=values.sleep_quality,
            soreness=values.soreness,
            mood=values.mood,
            hrv_ms=values.hrv_ms if hrv_baseline else None,
            hrv_baseline=tuple(hrv_baseline),
            resting_hr=values.resting_hr if rhr_baseline else None,
            resting_hr_baseline=fmean(rhr_baseline) if rhr_baseline else None,
            pain_reported=values.pain,
        )
    )


def new_baselines(
    day: date, values: CheckinValues, previous: Sequence[tuple[date, CheckinValues]]
) -> list[HeartValue]:
    """The heart values that now come from another source than in the check-ins of the baseline
    window, so they count again only after a few check-ins. Named on the first check-in with the
    new source only: the next one has this one before it."""
    earlier = [v for d, v in previous if 0 < (day - d).days <= BASELINE_DAYS]
    hrv = [(v.hrv_source, v.hrv_method) for v in earlier if v.hrv_ms is not None]
    resting = [v.resting_hr_source for v in earlier if v.resting_hr is not None]
    changed = []
    if values.hrv_source is not None and hrv and (values.hrv_source, values.hrv_method) not in hrv:
        changed.append(HeartValue.HRV)
    if values.resting_hr_source is not None and resting and values.resting_hr_source not in resting:
        changed.append(HeartValue.RESTING_HR)
    return changed
