"""Phase B2: Update show_seat_status enum to 5 canonical SRS seat states

Revision ID: 0003_phase_b2_seat_states
Revises: 0002_phase_b1_auth
Create Date: 2026-12-05 21:25:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = "0003_phase_b2_seat_states"
down_revision: Union[str, Sequence[str], None] = "0002_phase_b1_auth"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE show_seat_status RENAME VALUE 'available' TO 'Available'")
        op.execute("ALTER TYPE show_seat_status RENAME VALUE 'booked' TO 'Booked'")
        op.execute("ALTER TYPE show_seat_status RENAME VALUE 'blocked' TO 'Maintenance_Blocked'")
        op.execute("ALTER TYPE show_seat_status ADD VALUE IF NOT EXISTS 'Locked_Temporary'")
        op.execute("ALTER TYPE show_seat_status ADD VALUE IF NOT EXISTS 'Booking_Pending'")


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE show_seat_status RENAME VALUE 'Available' TO 'available'")
        op.execute("ALTER TYPE show_seat_status RENAME VALUE 'Booked' TO 'booked'")
        op.execute("ALTER TYPE show_seat_status RENAME VALUE 'Maintenance_Blocked' TO 'blocked'")

