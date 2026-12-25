"""device sleep and recovery: day values, where a check-in's values come from, the choice

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-24 22:00:00.000000+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SOURCES = ("whoop", "polar", "withings", "apple_health", "health_connect")


def _source(name: str) -> sa.Enum:
    return sa.Enum(*SOURCES, name=name, native_enum=False, length=16)


def _method() -> sa.Enum:
    return sa.Enum("rmssd", "sdnn", name="hrv_method", native_enum=False, length=8)


def upgrade() -> None:
    op.create_table(
        "recovery_days",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("source", _source("recovery_source"), nullable=False),
        sa.Column("sleep_min", sa.SmallInteger(), nullable=True),
        sa.Column("hrv_ms", sa.Float(), nullable=True),
        sa.Column("hrv_method", _method(), nullable=True),
        sa.Column("resting_hr", sa.Float(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("sleep_min BETWEEN 60 AND 960", name=op.f("ck_recovery_days_sleep_min")),
        sa.CheckConstraint("hrv_ms BETWEEN 5 AND 300", name=op.f("ck_recovery_days_hrv_ms")),
        sa.CheckConstraint(
            "resting_hr BETWEEN 25 AND 120", name=op.f("ck_recovery_days_resting_hr")
        ),
        sa.CheckConstraint(
            "(hrv_ms IS NULL) = (hrv_method IS NULL)", name=op.f("ck_recovery_days_hrv_method")
        ),
        sa.PrimaryKeyConstraint("user_id", "day", "source", name=op.f("pk_recovery_days")),
    )
    op.add_column("checkin_daily", sa.Column("sleep_hours_source", _source("sleep_hours_source")))
    op.add_column("checkin_daily", sa.Column("hrv_source", _source("hrv_source")))
    op.add_column("checkin_daily", sa.Column("hrv_method", _method()))
    op.add_column("checkin_daily", sa.Column("resting_hr_source", _source("resting_hr_source")))
    # The API has always asked for RMSSD.
    op.execute("UPDATE checkin_daily SET hrv_method = 'rmssd' WHERE hrv_ms IS NOT NULL")
    op.add_column(
        "integrations_connections",
        sa.Column(
            "opted_in_kinds",
            sa.ARRAY(sa.String(length=16)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
    )
    op.add_column(
        "integrations_connections",
        sa.Column(
            "recovery_granted", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
    )
    # Polar's one scope covers sleep already; WHOOP and Withings need a new sign-in.
    op.execute(
        "UPDATE integrations_connections SET recovery_granted = true WHERE provider = 'polar'"
    )


def downgrade() -> None:
    op.drop_column("integrations_connections", "recovery_granted")
    op.drop_column("integrations_connections", "opted_in_kinds")
    for column in ("resting_hr_source", "hrv_method", "hrv_source", "sleep_hours_source"):
        op.drop_column("checkin_daily", column)
    op.drop_table("recovery_days")
