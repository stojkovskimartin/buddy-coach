"""Tables owned by the workouts module (no foreign keys to other modules, ADR-0002)."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
    Index,
    SmallInteger,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.core.db import Base, TimestampMixin
from buddy_coach.workouts.domain import ActivityType, LoadSource, RpeSource, WorkoutSource


def _enum(enum_cls: type, name: str) -> Enum:
    return Enum(
        enum_cls,
        name=name,
        native_enum=False,
        length=32,
        values_callable=lambda cls: [str(m.value) for m in cls],
    )


class Workout(TimestampMixin, Base):
    """One training session. (user, source, external_id) is unique, so re-imports update.

    A workout the athlete deletes keeps its row with ``deleted_at`` set, so a later sync of the
    same (source, external_id) does not bring it back; it is left out of every list and of the
    training load, and erased with the account.

    ``day`` is the athlete's calendar day when the workout was stored; a later change of the
    profile time zone does not move existing workouts.
    """

    __tablename__ = "workouts_sessions"
    __table_args__ = (
        UniqueConstraint("user_id", "source", "external_id", name="uq_workouts_sessions_source_id"),
        Index("ix_workouts_sessions_user_day", "user_id", "day"),
        CheckConstraint("duration_min > 0 AND duration_min <= 1440", name="duration"),
        CheckConstraint(
            "distance_km IS NULL OR (distance_km >= 0 AND distance_km <= 1000)",
            name="distance_km",
        ),
        CheckConstraint(
            "elevation_gain_m IS NULL OR (elevation_gain_m >= 0 AND elevation_gain_m <= 10000)",
            name="elevation_gain_m",
        ),
        CheckConstraint("avg_hr IS NULL OR (avg_hr >= 30 AND avg_hr <= 230)", name="avg_hr"),
        CheckConstraint("max_hr IS NULL OR (max_hr >= 30 AND max_hr <= 240)", name="max_hr"),
        CheckConstraint("avg_hr IS NULL OR max_hr IS NULL OR max_hr >= avg_hr", name="hr_order"),
        CheckConstraint("kcal IS NULL OR (kcal >= 0 AND kcal <= 20000)", name="kcal"),
        CheckConstraint("rpe IS NULL OR rpe BETWEEN 1 AND 10", name="rpe"),
        CheckConstraint(
            "(rpe IS NULL AND rpe_source IS NULL) "
            "OR (rpe IS NOT NULL AND rpe_source IS NOT NULL "
            "AND rpe_source IN ('athlete', 'device'))",
            name="rpe_source_pair",
        ),
        CheckConstraint("feeling IS NULL OR feeling BETWEEN 1 AND 5", name="feeling"),
        CheckConstraint("load >= 0", name="load"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    source: Mapped[WorkoutSource] = mapped_column(_enum(WorkoutSource, "workout_source"))
    external_id: Mapped[str] = mapped_column(String(128), nullable=False)
    activity: Mapped[ActivityType] = mapped_column(_enum(ActivityType, "activity_type"))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    day: Mapped[date] = mapped_column(Date, nullable=False)
    duration_min: Mapped[float] = mapped_column(Float, nullable=False)
    distance_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    elevation_gain_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_hr: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_hr: Mapped[float | None] = mapped_column(Float, nullable=True)
    kcal: Mapped[float | None] = mapped_column(Float, nullable=True)
    rpe: Mapped[float | None] = mapped_column(Float, nullable=True)
    rpe_source: Mapped[RpeSource | None] = mapped_column(
        _enum(RpeSource, "rpe_source"), nullable=True
    )
    feeling: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    pain: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    load: Mapped[float] = mapped_column(Float, nullable=False)
    load_source: Mapped[LoadSource] = mapped_column(_enum(LoadSource, "load_source"))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
