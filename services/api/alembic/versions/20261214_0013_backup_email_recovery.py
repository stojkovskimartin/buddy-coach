"""backup e-mail address and recovery after a lost phone and lost recovery codes

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-14 12:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "identity_backup_emails",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["identity_users.id"],
            name=op.f("fk_identity_backup_emails_user_id_identity_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_identity_backup_emails")),
    )

    op.create_table(
        "identity_mfa_recoveries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("eligible_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["identity_users.id"],
            name=op.f("fk_identity_mfa_recoveries_user_id_identity_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_identity_mfa_recoveries")),
    )
    op.create_index(
        op.f("ix_identity_mfa_recoveries_user_id"),
        "identity_mfa_recoveries",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        "uq_identity_mfa_recoveries_one_open",
        "identity_mfa_recoveries",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("cancelled_at IS NULL AND completed_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_identity_mfa_recoveries_one_open", table_name="identity_mfa_recoveries")
    op.drop_index(op.f("ix_identity_mfa_recoveries_user_id"), table_name="identity_mfa_recoveries")
    op.drop_table("identity_mfa_recoveries")
    op.drop_table("identity_backup_emails")
