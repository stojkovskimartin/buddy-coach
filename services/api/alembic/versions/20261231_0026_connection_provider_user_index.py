"""integrations: index connections by provider and provider user id for webhooks

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-31 03:00:00.000000+00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "ix_integrations_connections_provider_user",
        "integrations_connections",
        ["provider", "provider_user_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_integrations_connections_provider_user", table_name="integrations_connections"
    )
