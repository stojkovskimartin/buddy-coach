"""Table owned by the coach module (no foreign keys to other modules, ADR-0002)."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, LargeBinary, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from buddy_coach.core.db import Base


class CoachTurn(Base):
    """One exchange with the coach. The texts, and whether the Safety Guard stepped in, are
    encrypted (ADR-0021); the plain columns say when, in which language and which specialist.

    The id may come from the client, so it is unique per user only. ``position`` orders a user's
    conversation from 1; a message sent again moves to the end.
    """

    __tablename__ = "coach_turns"
    __table_args__ = (
        Index("uq_coach_turns_user_position", "user_id", "position", unique=True),
        Index("ix_coach_turns_asked_at", "asked_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    language: Mapped[str] = mapped_column(String(8), nullable=False)
    asked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    message_sealed: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    agent: Mapped[str | None] = mapped_column(String(32))
    replied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reply_sealed: Mapped[bytes | None] = mapped_column(LargeBinary)
