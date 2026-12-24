"""Rules of the daily check-in, free of frameworks.

A check-in belongs to the athlete's local calendar day. It can be entered for today or, if
forgotten, for up to ``MAX_LATE_DAYS`` days back; never for the future.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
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
    sleep_hours_source: RecoverySource | None = None
    hrv_source: RecoverySource | None = None
    hrv_method: HrvMethod | None = None
    resting_hr_source: RecoverySource | None = None


def with_sources(
    values: CheckinValues,
    sent: Collection[str],
    stored: CheckinValues | None,
    device: DeviceDay,
) -> CheckinValues:
    """The check-in to save, with where each device value comes from.

    A value equal to the device's was taken from it, one equal to the stored check-in keeps its
    source, and any other was typed in. HRV or resting heart rate that were not ``sent`` keep
    what is stored: a client without these fields (the phone app) must not erase them. Sleep
    hours not sent are cleared, as both apps do it.
    """
    if stored is not None and "hrv_ms" not in sent:
        values = replace(values, hrv_ms=stored.hrv_ms)
    if stored is not None and "resting_hr" not in sent:
        values = replace(values, resting_hr=stored.resting_hr)

    def source(
        value: float | None,
        reading: Reading | None,
        old: float | None,
        old_source: RecoverySource | None,
    ) -> RecoverySource | None:
        if value is None:
            return None
        if reading is not None and value == reading.value:
            return reading.source
        return old_source if value == old else None

    old = stored or CheckinValues(1, 1, 1)
    hrv_source = source(values.hrv_ms, device.hrv_ms, old.hrv_ms, old.hrv_source)
    method = None
    if values.hrv_ms is not None:
        # A typed value corrects what the athlete sees, so it is on that scale; else RMSSD,
        # which the API has always asked for.
        shown = hrv_source or (device.hrv_ms.source if device.hrv_ms else None)
        method = HRV_METHOD[shown] if shown else old.hrv_method or HrvMethod.RMSSD
    return replace(
        values,
        sleep_hours_source=source(
            values.sleep_hours, device.sleep_hours, old.sleep_hours, old.sleep_hours_source
        ),
        hrv_source=hrv_source,
        hrv_method=method,
        resting_hr_source=source(
            values.resting_hr, device.resting_hr, old.resting_hr, old.resting_hr_source
        ),
    )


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
