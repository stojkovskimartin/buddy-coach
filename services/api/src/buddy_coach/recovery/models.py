"""Tables owned by the recovery module (no foreign keys to other modules, ADR-0002)."""

from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import CheckConstraint, Date, Enum, Float, SmallInteger, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.core.db import Base, TimestampMixin
from buddy_coach.recovery.domain import HRV_MS, RESTING_HR, SLEEP_MIN, HrvMethod, RecoverySource


class RecoveryDay(TimestampMixin, Base):
    """What one source says about one day (the day of waking): values only, no night times or
    samples (ADR-0026)."""

    __tablename__ = "recovery_days"
    __table_args__ = (
        CheckConstraint(f"sleep_min BETWEEN {SLEEP_MIN[0]} AND {SLEEP_MIN[1]}", name="sleep_min"),
        CheckConstraint(f"hrv_ms BETWEEN {HRV_MS[0]:g} AND {HRV_MS[1]:g}", name="hrv_ms"),
        CheckConstraint(
            f"resting_hr BETWEEN {RESTING_HR[0]:g} AND {RESTING_HR[1]:g}", name="resting_hr"
        ),
        CheckConstraint("(hrv_ms IS NULL) = (hrv_method IS NULL)", name="hrv_method"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    source: Mapped[RecoverySource] = mapped_column(
        Enum(
            RecoverySource,
            name="recovery_source",
            native_enum=False,
            length=16,
            values_callable=lambda cls: [str(m.value) for m in cls],
        ),
        primary_key=True,
    )
    sleep_min: Mapped[int | None] = mapped_column(SmallInteger)
    hrv_ms: Mapped[float | None] = mapped_column(Float)
    hrv_method: Mapped[HrvMethod | None] = mapped_column(
        Enum(
            HrvMethod,
            name="hrv_method",
            native_enum=False,
            length=8,
            values_callable=lambda cls: [str(m.value) for m in cls],
        )
    )
    resting_hr: Mapped[float | None] = mapped_column(Float)
