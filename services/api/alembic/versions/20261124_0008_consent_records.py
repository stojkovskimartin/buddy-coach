"""consent records

Revision ID: 0008
Revises: 0007
Create Date: 2026-11-24 14:38:54.100050+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "consent_records",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "purpose",
            sa.Enum(
                "health_data", "ai_coach", name="consent_purpose", native_enum=False, length=32
            ),
            nullable=False,
        ),
        sa.Column("granted", sa.Boolean(), nullable=False),
        sa.Column("purpose_version", sa.Integer(), nullable=False),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_consent_records")),
    )
    op.create_index(
        "ix_consent_records_user_purpose",
        "consent_records",
        ["user_id", "purpose", "id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_consent_records_user_purpose", table_name="consent_records")
    op.drop_table("consent_records")
