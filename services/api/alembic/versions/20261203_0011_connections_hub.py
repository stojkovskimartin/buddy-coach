"""connections hub: re-auth state, import choices, provider user id, sync history

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-03 12:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "integrations_connections",
        sa.Column("needs_reauth", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column(
        "integrations_connections",
        sa.Column(
            "excluded_kinds",
            sa.ARRAY(sa.String(length=16)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
    )
    op.add_column(
        "integrations_connections",
        sa.Column("provider_user_id", sa.String(length=64), nullable=True),
    )
    op.create_table(
        "integrations_sync_runs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("connection_id", sa.Uuid(), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "trigger",
            sa.Enum("connect", "manual", name="sync_trigger", native_enum=False, length=8),
            nullable=False,
        ),
        sa.Column(
            "outcome",
            sa.Enum("ok", "failed", "reauth", name="sync_outcome", native_enum=False, length=8),
            nullable=False,
        ),
        sa.Column("created", sa.Integer(), nullable=False),
        sa.Column("updated", sa.Integer(), nullable=False),
        sa.Column("skipped", sa.Integer(), nullable=False),
        sa.Column("error_code", sa.String(length=32), nullable=True),
        sa.ForeignKeyConstraint(
            ["connection_id"],
            ["integrations_connections.id"],
            name=op.f("fk_integrations_sync_runs_connection_id_integrations_connections"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_integrations_sync_runs")),
    )
    op.create_index(
        "ix_integrations_sync_runs_connection_started",
        "integrations_sync_runs",
        ["connection_id", "started_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_integrations_sync_runs_connection_started", table_name="integrations_sync_runs"
    )
    op.drop_table("integrations_sync_runs")
    op.drop_column("integrations_connections", "provider_user_id")
    op.drop_column("integrations_connections", "excluded_kinds")
    op.drop_column("integrations_connections", "needs_reauth")
