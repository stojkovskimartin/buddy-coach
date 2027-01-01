"""profile: health check (points, injured areas, points a doctor cleared) and food habits

Revision ID: 0028
Revises: 0027
Create Date: 2027-01-01 03:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0028"
down_revision: str | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

POINTS = (
    "heart_condition",
    "chest_pain",
    "high_blood_pressure",
    "dizziness_fainting",
    "insulin_diabetes",
    "long_term_illness",
    "pregnancy_birth",
    "bone_joint",
    "injury",
    "supervised_only",
)
AREAS = ("neck", "shoulder", "arm_hand", "back", "hip", "knee", "lower_leg_foot", "other")
DIETS = ("everything", "vegetarian", "vegan", "pescetarian", "halal", "kosher")
ALLERGENS = (
    "gluten",
    "crustaceans",
    "eggs",
    "fish",
    "peanuts",
    "soya",
    "milk",
    "nuts",
    "celery",
    "mustard",
    "sesame",
    "sulphites",
    "lupin",
    "molluscs",
    "other",
)


def _enum(name: str, *values: str) -> sa.Enum:
    return sa.Enum(*values, name=name, native_enum=False, length=32)


def upgrade() -> None:
    # Null is "not asked", so no column has a default.
    for column in (
        sa.Column("health_points", sa.ARRAY(_enum("health_point", *POINTS))),
        sa.Column("injury_areas", sa.ARRAY(_enum("injury_area", *AREAS))),
        sa.Column("cleared_points", sa.ARRAY(_enum("cleared_point", *POINTS))),
        sa.Column("diet_type", _enum("diet_type", *DIETS)),
        sa.Column("allergies", sa.ARRAY(_enum("allergen", *ALLERGENS))),
        sa.Column("meals_per_day", sa.Integer()),
    ):
        op.add_column("profile_profiles", column)


def downgrade() -> None:
    for name in (
        "meals_per_day",
        "allergies",
        "diet_type",
        "cleared_points",
        "injury_areas",
        "health_points",
    ):
        op.drop_column("profile_profiles", name)
