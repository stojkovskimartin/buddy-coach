"""identity: a change of the account's address, waiting for its code or still reversible

Revision ID: 0029
Revises: 0028
Create Date: 2027-01-01 04:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "identity_email_changes",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("new_email", sa.String(length=320), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("old_email", sa.String(length=320), nullable=True),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["identity_users.id"],
            name=op.f("fk_identity_email_changes_user_id_identity_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_identity_email_changes")),
    )
    op.create_index(
        op.f("ix_identity_email_changes_old_email"),
        "identity_email_changes",
        ["old_email"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_identity_email_changes_old_email"), table_name="identity_email_changes")
    op.drop_table("identity_email_changes")
