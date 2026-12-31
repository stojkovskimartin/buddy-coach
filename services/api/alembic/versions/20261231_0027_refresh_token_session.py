"""identity: give every login session a stable id, shared by its refresh tokens

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-31 04:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("identity_refresh_tokens", sa.Column("session_id", sa.Uuid(), nullable=True))
    # A session's id is the id of its oldest token still stored; the others reach it through
    # their parents.
    op.execute(
        """
        WITH RECURSIVE family AS (
            SELECT id, id AS session_id FROM identity_refresh_tokens WHERE parent_id IS NULL
            UNION ALL
            SELECT child.id, family.session_id
            FROM identity_refresh_tokens AS child JOIN family ON child.parent_id = family.id
        )
        UPDATE identity_refresh_tokens AS token
        SET session_id = family.session_id FROM family WHERE family.id = token.id
        """
    )
    # The default lets the API of the previous version log people in until it is replaced.
    op.alter_column(
        "identity_refresh_tokens",
        "session_id",
        nullable=False,
        server_default=sa.text("gen_random_uuid()"),
    )


def downgrade() -> None:
    op.drop_column("identity_refresh_tokens", "session_id")
