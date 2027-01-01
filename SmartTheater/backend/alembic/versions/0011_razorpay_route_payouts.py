"""Add theater_payout_accounts table and Razorpay Route split-settlement columns on payments."""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0011_razorpay_route_payouts"
down_revision: Union[str, Sequence[str], None] = "0010_theater_ops_policies"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "theater_payout_accounts",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("theater_id", sa.String(length=36), sa.ForeignKey("theaters.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("account_holder_name", sa.String(length=160), nullable=False),
        sa.Column("bank_name", sa.String(length=120), nullable=False),
        sa.Column("account_number_encrypted", sa.Text(), nullable=False),
        sa.Column("account_number_masked", sa.String(length=32), nullable=False),
        sa.Column("ifsc_code", sa.String(length=20), nullable=False),
        sa.Column("upi_vpa", sa.String(length=100), nullable=True),
        sa.Column("razorpay_linked_account_id", sa.String(length=80), nullable=True),
        sa.Column("platform_commission_percent", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("kyc_status", sa.String(length=30), nullable=False, server_default="Pending"),
        sa.Column("settlement_enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_theater_payout_accounts_theater_id", "theater_payout_accounts", ["theater_id"], unique=True)
    op.create_index("ix_theater_payout_accounts_linked_id", "theater_payout_accounts", ["razorpay_linked_account_id"])

    op.add_column("payments", sa.Column("transfer_id", sa.String(length=80), nullable=True))
    op.add_column("payments", sa.Column("linked_account_id", sa.String(length=80), nullable=True))
    op.add_column("payments", sa.Column("theater_share_amount", sa.Float(), nullable=True))
    op.add_column("payments", sa.Column("platform_fee_amount", sa.Float(), nullable=True))
    op.add_column("payments", sa.Column("settlement_status", sa.String(length=30), nullable=False, server_default="pending"))
    op.add_column("payments", sa.Column("settled_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_payments_transfer_id", "payments", ["transfer_id"])


def downgrade() -> None:
    op.drop_index("ix_payments_transfer_id", table_name="payments")
    op.drop_column("payments", "settled_at")
    op.drop_column("payments", "settlement_status")
    op.drop_column("payments", "platform_fee_amount")
    op.drop_column("payments", "theater_share_amount")
    op.drop_column("payments", "linked_account_id")
    op.drop_column("payments", "transfer_id")
    op.drop_index("ix_theater_payout_accounts_linked_id", table_name="theater_payout_accounts")
    op.drop_index("ix_theater_payout_accounts_theater_id", table_name="theater_payout_accounts")
    op.drop_table("theater_payout_accounts")
