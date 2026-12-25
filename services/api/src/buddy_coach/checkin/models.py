"""Tables owned by the check-in module (no foreign keys to other modules, ADR-0002)."""

from __future__ import annotations

import uuid
from datetime import date
from enum import StrEnum

from sqlalchemy import Boolean, CheckConstraint, Date, Enum, Float, SmallInteger, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.checkin.domain import ValueSource
from buddy_coach.core.db import Base, TimestampMixin
from buddy_coach.recovery.domain import HrvMethod


def _text_enum(cls: type[StrEnum], name: str, length: int) -> Enum:
    return Enum(
        cls,
        name=name,
        native_enum=False,
        length=length,
        values_callable=lambda c: [str(m.value) for m in c],
    )


class DailyCheckin(TimestampMixin, Base):
    """One morning check-in per user and local calendar day. A ``*_source`` names the device a
    value was taken from (None: typed in); ``hrv_method`` goes with every HRV value."""

    __tablename__ = "checkin_daily"
    __table_args__ = (
        CheckConstraint("sleep_quality BETWEEN 1 AND 5", name="sleep_quality"),
        CheckConstraint("soreness BETWEEN 1 AND 5", name="soreness"),
        CheckConstraint("mood BETWEEN 1 AND 5", name="mood"),
        CheckConstraint("sleep_hours BETWEEN 0 AND 16", name="sleep_hours"),
        CheckConstraint("hrv_ms > 0 AND hrv_ms <= 300", name="hrv_ms"),
        CheckConstraint("resting_hr BETWEEN 25 AND 150", name="resting_hr"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    sleep_quality: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    soreness: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    mood: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    sleep_hours: Mapped[float | None] = mapped_column(Float, nullable=True)
    hrv_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    resting_hr: Mapped[float | None] = mapped_column(Float, nullable=True)
    pain: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    sleep_hours_source: Mapped[ValueSource | None] = mapped_column(
        _text_enum(ValueSource, "sleep_hours_source", 16)
    )
    hrv_source: Mapped[ValueSource | None] = mapped_column(
        _text_enum(ValueSource, "hrv_source", 16)
    )
    hrv_method: Mapped[HrvMethod | None] = mapped_column(_text_enum(HrvMethod, "hrv_method", 8))
    resting_hr_source: Mapped[ValueSource | None] = mapped_column(
        _text_enum(ValueSource, "resting_hr_source", 16)
    )
