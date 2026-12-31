"""Add city column to theaters for pan-India city filtering

Revision ID: 0008_theater_city
Revises: 0007_activity_logs
Create Date: 2026-12-23 10:48:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0008_theater_city"
down_revision: Union[str, Sequence[str], None] = "0007_activity_logs"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "theaters",
        sa.Column("city", sa.String(length=100), nullable=False, server_default="Nashik"),
    )
    op.create_index("ix_theaters_city", "theaters", ["city"])
    # Backfill existing rows cleanly if any location already names another city
    op.execute("UPDATE theaters SET city = 'Nashik' WHERE city IS NULL OR city = ''")


def downgrade() -> None:
    op.drop_index("ix_theaters_city", table_name="theaters")
    op.drop_column("theaters", "city")
