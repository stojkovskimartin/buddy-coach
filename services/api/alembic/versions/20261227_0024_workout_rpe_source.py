"""workouts: track rpe_source (athlete or device) on workouts_sessions

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-27 16:50:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CONSTRAINT = "ck_workouts_sessions_rpe_source_pair"
_CONDITION = (
    "(rpe IS NULL AND rpe_source IS NULL) "
    "OR (rpe IS NOT NULL AND rpe_source IS NOT NULL AND rpe_source IN ('athlete', 'device'))"
)


def upgrade() -> None:
    op.add_column(
        "workouts_sessions",
        sa.Column("rpe_source", sa.String(length=32), nullable=True),
    )
    # ADR-0026 conservative backfill: only workouts logged manually count as athlete-supplied.
    op.execute(
        "UPDATE workouts_sessions "
        "SET rpe_source = CASE WHEN source = 'manual' THEN 'athlete' ELSE 'device' END "
        "WHERE rpe IS NOT NULL"
    )
    op.create_check_constraint(op.f(_CONSTRAINT), "workouts_sessions", _CONDITION)


def downgrade() -> None:
    op.drop_constraint(op.f(_CONSTRAINT), "workouts_sessions", type_="check")
    op.drop_column("workouts_sessions", "rpe_source")
