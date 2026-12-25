"""identity: link rotated refresh tokens to their parent for lost-answer recovery

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-25 22:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "identity_refresh_tokens",
        sa.Column(
            "parent_id",
            sa.Uuid(),
            sa.ForeignKey("identity_refresh_tokens.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index(
        op.f("ix_identity_refresh_tokens_parent_id"),
        "identity_refresh_tokens",
        ["parent_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_identity_refresh_tokens_parent_id"), table_name="identity_refresh_tokens"
    )
    op.drop_column("identity_refresh_tokens", "parent_id")
