"""recovery codes carry the id of the media key their HMAC was made with (ADR-0020)

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-22 09:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Every code stored so far was made with the first key, id 1.
    op.add_column(
        "identity_recovery_codes",
        sa.Column("key_id", sa.SmallInteger(), server_default="1", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("identity_recovery_codes", "key_id")
