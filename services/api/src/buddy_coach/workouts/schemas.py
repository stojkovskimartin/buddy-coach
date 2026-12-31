"""Public request/response models of the workouts module."""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from datetime import date, datetime
from typing import Any

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    PrivateAttr,
    ValidationError,
    model_validator,
)

from buddy_coach.science.training import RampVerdict
from buddy_coach.workouts.domain import (
    MAX_IMPORT_BATCH,
    ActivityType,
    LoadSource,
    RpeSource,
    WorkoutSource,
)


def _safe_external_id(item: object) -> str | None:
    """Return ``external_id`` only when it is a safe non-empty string without control chars."""
    if not isinstance(item, Mapping):
        return None
    raw = item.get("external_id")
    if not isinstance(raw, str) or not (1 <= len(raw) <= 128):
        return None
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        return None
    return raw


def _safe_reason(exc: ValidationError) -> str:
    """Build a short reason from error field names and types only (never values or messages)."""
    errors = exc.errors(include_input=False)
    if not errors:
        return "invalid_workout"
    first = errors[0]
    err_type = str(first.get("type", "invalid"))
    loc = tuple(str(part) for part in first.get("loc", ()))
    if not loc:
        return f"workout: {err_type}"
    return f"{'.'.join(loc)}: {err_type}"


class WorkoutData(BaseModel):
    """What a device, an app or the athlete reports about a session."""

    activity: ActivityType
    started_at: AwareDatetime = Field(description="Start time with its UTC offset")
    duration_min: float = Field(gt=0, le=1440)
    distance_km: float | None = Field(default=None, ge=0, le=1000)
    elevation_gain_m: float | None = Field(default=None, ge=0, le=10000)
    avg_hr: float | None = Field(default=None, ge=30, le=230)
    max_hr: float | None = Field(default=None, ge=30, le=240)
    kcal: float | None = Field(default=None, ge=0, le=20000)
    rpe: float | None = Field(
        default=None, ge=1, le=10, description="Effort 1 (very easy) - 10 (max)"
    )
    feeling: int | None = Field(default=None, ge=1, le=5, description="1 = awful, 5 = great")
    pain: bool | None = Field(default=None, description="Pain (not normal soreness) in or after it")

    @model_validator(mode="after")
    def _max_not_below_average(self) -> WorkoutData:
        if self.avg_hr is not None and self.max_hr is not None and self.max_hr < self.avg_hr:
            raise ValueError("max_hr cannot be below avg_hr")
        return self


class ImportedWorkout(WorkoutData):
    """A session from a device or app, identified by that source's own id."""

    source: WorkoutSource
    external_id: str = Field(min_length=1, max_length=128)


class ActivityFileWorkout(ImportedWorkout):
    """A session from a GPX or TCX file, and how to find it under the id it was stored with when
    ids were a hash of the whole file (times without a zone were then read as UTC)."""

    former_id_like: str
    former_starts: tuple[AwareDatetime, ...]


class RejectedWorkout(BaseModel):
    """One workout in an import batch that failed validation and was skipped."""

    index: int = Field(ge=0)
    external_id: str | None = None
    reason: str


class ImportIn(BaseModel):
    """A batch from one sync. Sending the same workouts again updates them, never duplicates.
    Invalid individual items are collected in ``rejected`` instead of failing the whole batch."""

    workouts: list[ImportedWorkout] = Field(
        max_length=MAX_IMPORT_BATCH,
        json_schema_extra={"minItems": 1},
    )
    _rejected: list[RejectedWorkout] = PrivateAttr(default_factory=list)

    @property
    def rejected(self) -> list[RejectedWorkout]:
        """Items that failed validation in the incoming batch."""
        return self._rejected

    @model_validator(mode="wrap")
    @classmethod
    def _split_invalid(cls, data: Any, handler: Any) -> ImportIn:
        if not isinstance(data, Mapping) or "workouts" not in data:
            result: ImportIn = handler(data)
            return result
        raw_workouts = data["workouts"]
        if not isinstance(raw_workouts, list) or len(raw_workouts) > MAX_IMPORT_BATCH:
            failed: ImportIn = handler(data)
            return failed
        if not raw_workouts:
            msg = "Send at least one workout."
            raise ValueError(msg)
        valid: list[ImportedWorkout] = []
        rejected: list[RejectedWorkout] = []
        for idx, item in enumerate(raw_workouts):
            try:
                valid.append(ImportedWorkout.model_validate(item))
            except ValidationError as exc:
                rejected.append(
                    RejectedWorkout(
                        index=idx,
                        external_id=_safe_external_id(item),
                        reason=_safe_reason(exc),
                    )
                )
        parsed: ImportIn = handler({"workouts": valid})
        parsed._rejected = rejected
        return parsed


class ImportResult(BaseModel):
    """How many workouts were new, updated, skipped (deleted earlier), and rejected (invalid)."""

    created: int
    updated: int
    skipped: int
    rejected: list[RejectedWorkout] = Field(default_factory=list)


class WorkoutSourceOut(BaseModel):
    """A source the athlete has workouts from: how many and the latest one."""

    source: WorkoutSource
    workouts: int
    last_at: datetime


class FeedbackIn(BaseModel):
    """How the session felt. Only the fields sent are changed."""

    rpe: float | None = Field(default=None, ge=1, le=10)
    feeling: int | None = Field(default=None, ge=1, le=5)
    pain: bool | None = None


class WorkoutEdit(BaseModel):
    """Corrections to a workout logged by hand. Only the fields sent are changed; distance and
    average heart rate can be cleared with null."""

    activity: ActivityType | None = None
    started_at: AwareDatetime | None = Field(default=None, description="Start time with its offset")
    duration_min: float | None = Field(default=None, gt=0, le=1440)
    distance_km: float | None = Field(default=None, ge=0, le=1000)
    avg_hr: float | None = Field(default=None, ge=30, le=230)

    @model_validator(mode="after")
    def _something_and_no_null_required_field(self) -> WorkoutEdit:
        if not self.model_fields_set:
            raise ValueError("Send at least one field to change.")
        for name in ("activity", "started_at", "duration_min"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


class WorkoutOut(BaseModel):
    """A stored workout with its training load."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    source: WorkoutSource
    activity: ActivityType
    started_at: datetime
    day: date
    duration_min: float
    distance_km: float | None
    elevation_gain_m: float | None
    avg_hr: float | None
    max_hr: float | None
    kcal: float | None
    rpe: float | None
    rpe_source: RpeSource | None = None
    feeling: int | None
    pain: bool
    load: float
    load_source: LoadSource


class WorkoutRecord(WorkoutOut):
    """A stored workout for the data export; ``deleted_at`` is set on one the athlete deleted
    (kept so a re-sync skips it, erased with the account)."""

    deleted_at: datetime | None


class DayLoadOut(BaseModel):
    """Training load, fitness, fatigue and form of one day."""

    day: date
    load: float
    fitness: float
    fatigue: float
    form: float


class RampOut(BaseModel):
    """This week's load (the last 7 days, today included even if it is not over) against the
    7 days before."""

    last_week_load: float
    this_week_load: float
    max_allowed_load: float
    verdict: RampVerdict


class LoadOut(BaseModel):
    """Where the athlete's training stands today, and the days that led there."""

    today: DayLoadOut
    acute_chronic_ratio: float | None = Field(
        description="Fatigue / fitness; above 1.5 load is rising faster than the body adapts"
    )
    ramp: RampOut
    days: list[DayLoadOut]
    excluded_activities: list[str] = Field(
        description="Long, easy activities left out of this summary (still stored and listed)"
    )
