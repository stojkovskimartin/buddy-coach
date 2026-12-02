"""accounts v2: e-mail verification, codes, attempt limits

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-02 22:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "identity_users",
        sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Accounts made before verification existed keep logging in.
    op.execute("UPDATE identity_users SET email_verified_at = created_at")

    op.create_table(
        "identity_email_codes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("purpose", sa.String(length=8), nullable=False),
        sa.Column("code_hmac", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["identity_users.id"],
            name=op.f("fk_identity_email_codes_user_id_identity_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_identity_email_codes")),
        sa.UniqueConstraint("user_id", "purpose", name=op.f("uq_identity_email_codes_user_id")),
    )

    op.create_table(
        "identity_rate_limits",
        sa.Column("key_hmac", sa.String(length=64), nullable=False),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("key_hmac", "window_start", name=op.f("pk_identity_rate_limits")),
    )
    op.create_index(
        op.f("ix_identity_rate_limits_window_start"),
        "identity_rate_limits",
        ["window_start"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_identity_rate_limits_window_start"), table_name="identity_rate_limits")
    op.drop_table("identity_rate_limits")
    op.drop_table("identity_email_codes")
    op.drop_column("identity_users", "email_verified_at")
