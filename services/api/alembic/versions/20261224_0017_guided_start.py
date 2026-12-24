"""guided start: daily movement outside training, whether the web's setup is still open

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-24 23:30:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MOVEMENT = ("mostly_sitting", "partly_on_feet", "mostly_on_feet", "physical_work")


def upgrade() -> None:
    op.add_column(
        "profile_profiles",
        sa.Column(
            "daily_movement",
            sa.Enum(*MOVEMENT, name="daily_movement", native_enum=False, length=32),
            nullable=True,
        ),
    )
    # False for every existing profile: nobody who already uses the app is sent through the setup.
    op.add_column(
        "profile_profiles",
        sa.Column("setup_open", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("profile_profiles", "setup_open")
    op.drop_column("profile_profiles", "daily_movement")
