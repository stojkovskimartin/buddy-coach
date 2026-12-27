"""identity: store session creation time and client kind on refresh tokens

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-27 11:15:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "identity_refresh_tokens",
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.add_column(
        "identity_refresh_tokens",
        sa.Column(
            "client_kind",
            sa.String(16),
            server_default="app",
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("identity_refresh_tokens", "client_kind")
    op.drop_column("identity_refresh_tokens", "created_at")
