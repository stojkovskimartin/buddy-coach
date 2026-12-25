"""integrations: store pending OAuth state nonces so each state is single-use

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-25 23:30:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "integrations_oauth_states",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "provider",
            sa.Enum(
                "withings",
                "whoop",
                "polar",
                name="integration_provider",
                native_enum=False,
                length=32,
            ),
            nullable=False,
        ),
        sa.Column("nonce_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "provider", name=op.f("pk_integrations_oauth_states")),
    )
    op.create_index(
        op.f("ix_integrations_oauth_states_expires_at"),
        "integrations_oauth_states",
        ["expires_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_integrations_oauth_states_expires_at"), table_name="integrations_oauth_states"
    )
    op.drop_table("integrations_oauth_states")
