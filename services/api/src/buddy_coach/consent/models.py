"""Tables owned by the consent module (no foreign keys to other modules, ADR-0002)."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Enum, Identity, Index, Integer, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.consent.domain import ConsentPurpose
from buddy_coach.core.db import Base


class ConsentRecord(Base):
    """One consent decision. Rows are only ever added (and erased with the account); the
    newest row per (user, purpose) is the state. ``id`` grows with every insert, so it orders
    decisions even when two share a timestamp."""

    __tablename__ = "consent_records"
    __table_args__ = (Index("ix_consent_records_user_purpose", "user_id", "purpose", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    purpose: Mapped[ConsentPurpose] = mapped_column(
        Enum(
            ConsentPurpose,
            name="consent_purpose",
            native_enum=False,
            length=32,
            values_callable=lambda cls: [str(m.value) for m in cls],
        ),
        nullable=False,
    )
    granted: Mapped[bool] = mapped_column(Boolean, nullable=False)
    purpose_version: Mapped[int] = mapped_column(Integer, nullable=False)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
