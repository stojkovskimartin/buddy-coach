"""connected accounts: the kinds read by the last syncs, so a newly chosen one can be read at once

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-25 12:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "integrations_connections",
        sa.Column(
            "recent_kinds",
            sa.ARRAY(sa.String(16)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("integrations_connections", "recent_kinds")
