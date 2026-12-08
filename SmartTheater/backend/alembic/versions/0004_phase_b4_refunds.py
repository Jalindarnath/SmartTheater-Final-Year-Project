"""Phase B4: Add refund_requests.flagged_for_review and razorpay_refund_id

Revision ID: 0004_phase_b4_refunds
Revises: 0003_phase_b2_seat_states
Create Date: 2026-12-06 08:45:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004_phase_b4_refunds"
down_revision: Union[str, Sequence[str], None] = "0003_phase_b2_seat_states"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "refund_requests",
        sa.Column("flagged_for_review", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "refund_requests",
        sa.Column("razorpay_refund_id", sa.String(length=100), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("refund_requests", "razorpay_refund_id")
    op.drop_column("refund_requests", "flagged_for_review")

