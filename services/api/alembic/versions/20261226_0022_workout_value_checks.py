"""workouts: add check constraints for distance, elevation, heart rate and calories

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-26 22:30:00.000000+00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHECKS = (
    ("distance_km", "distance_km IS NULL OR (distance_km >= 0 AND distance_km <= 1000)"),
    (
        "elevation_gain_m",
        "elevation_gain_m IS NULL OR (elevation_gain_m >= 0 AND elevation_gain_m <= 10000)",
    ),
    ("avg_hr", "avg_hr IS NULL OR (avg_hr >= 30 AND avg_hr <= 230)"),
    ("max_hr", "max_hr IS NULL OR (max_hr >= 30 AND max_hr <= 240)"),
    ("hr_order", "avg_hr IS NULL OR max_hr IS NULL OR max_hr >= avg_hr"),
    ("kcal", "kcal IS NULL OR (kcal >= 0 AND kcal <= 20000)"),
)


def upgrade() -> None:
    for name, condition in _CHECKS:
        op.create_check_constraint(
            op.f(f"ck_workouts_sessions_{name}"), "workouts_sessions", condition
        )


def downgrade() -> None:
    for name, _ in reversed(_CHECKS):
        op.drop_constraint(op.f(f"ck_workouts_sessions_{name}"), "workouts_sessions", type_="check")
