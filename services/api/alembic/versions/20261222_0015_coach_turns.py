"""the conversation with the coach (ADR-0021)

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-22 10:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "coach_turns",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("language", sa.String(length=8), nullable=False),
        sa.Column("asked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("message_sealed", sa.LargeBinary(), nullable=False),
        sa.Column("agent", sa.String(length=32), nullable=True),
        sa.Column("replied_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reply_sealed", sa.LargeBinary(), nullable=True),
        sa.PrimaryKeyConstraint("user_id", "id", name=op.f("pk_coach_turns")),
    )
    op.create_index(
        "uq_coach_turns_user_position", "coach_turns", ["user_id", "position"], unique=True
    )
    op.create_index("ix_coach_turns_asked_at", "coach_turns", ["asked_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_coach_turns_asked_at", table_name="coach_turns")
    op.drop_index("uq_coach_turns_user_position", table_name="coach_turns")
    op.drop_table("coach_turns")
