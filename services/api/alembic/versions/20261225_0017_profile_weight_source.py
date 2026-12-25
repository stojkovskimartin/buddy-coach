"""where the profile's weight comes from (Withings weights stay out of the coach, ADR-0026)

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-25 03:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("profile_profiles", sa.Column("weight_source", sa.String(length=32)))
    # The newest weigh-in set the weight. Without one left, a connected Withings account may have.
    op.execute(
        """
        UPDATE profile_profiles p SET weight_source = COALESCE(
            (SELECT w.source FROM body_weights w WHERE w.user_id = p.user_id
             ORDER BY w.measured_at DESC, w.created_at DESC, w.id LIMIT 1),
            (SELECT c.provider FROM integrations_connections c
             WHERE c.user_id = p.user_id AND c.provider = 'withings')
        )
        """
    )


def downgrade() -> None:
    op.drop_column("profile_profiles", "weight_source")
