"""Phase B5: Support ticket pipeline enums, audit columns, notifications, and rules versioning

Revision ID: 0005_phase_b5_ticket_pipeline
Revises: 0004_phase_b4_refunds
Create Date: 2026-12-06 09:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005_phase_b5_ticket_pipeline"
down_revision: Union[str, Sequence[str], None] = "0004_phase_b4_refunds"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        # Priority enum renames
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'Low' TO 'P4-LOW'")
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'Medium' TO 'P3-MEDIUM'")
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'High' TO 'P2-HIGH'")
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'Critical' TO 'P1-CRITICAL'")

        # Ticket status enum renames + canonical state additions
        op.execute("ALTER TYPE ticket_status RENAME VALUE 'Open' TO 'Auto_Routed'")
        op.execute("ALTER TYPE ticket_status RENAME VALUE 'In Progress' TO 'In_Progress'")
        for val in (
            "Submitted",
            "PII_Sanitized",
            "Classified",
            "Manual_Triage",
            "Escalated",
        ):
            op.execute(f"ALTER TYPE ticket_status ADD VALUE IF NOT EXISTS '{val}'")

    # New support_tickets columns
    op.add_column("support_tickets", sa.Column("raw_text", sa.Text(), nullable=True))
    op.add_column("support_tickets", sa.Column("sla_breached", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("support_tickets", sa.Column("safety_critical", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("support_tickets", sa.Column("needs_staff_confirmation", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("support_tickets", sa.Column("ai_enrichment_unavailable", sa.Boolean(), nullable=False, server_default=sa.false()))

    # FeedbackLog masked_text and confidence
    op.add_column("feedback_logs", sa.Column("masked_text", sa.Text(), nullable=True))
    op.add_column("feedback_logs", sa.Column("confidence", sa.Float(), nullable=True))

    # StaffNotification table
    op.create_table(
        "staff_notifications",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("ticket_id", sa.String(length=36), sa.ForeignKey("support_tickets.id"), nullable=False, index=True),
        sa.Column("department", sa.String(length=100), nullable=True),
        sa.Column("staff_id", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("priority", sa.String(length=20), nullable=True),
        sa.Column("is_read", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )

    # RulesConfigVersion table
    op.create_table(
        "rules_config_versions",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("rules_json", sa.JSON(), nullable=False),
        sa.Column("updated_by", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("updated_by_name", sa.String(length=120), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("rules_config_versions")
    op.drop_table("staff_notifications")
    op.drop_column("feedback_logs", "confidence")
    op.drop_column("feedback_logs", "masked_text")
    op.drop_column("support_tickets", "ai_enrichment_unavailable")
    op.drop_column("support_tickets", "needs_staff_confirmation")
    op.drop_column("support_tickets", "safety_critical")
    op.drop_column("support_tickets", "sla_breached")
    op.drop_column("support_tickets", "raw_text")

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'P4-LOW' TO 'Low'")
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'P3-MEDIUM' TO 'Medium'")
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'P2-HIGH' TO 'High'")
        op.execute("ALTER TYPE ticket_priority RENAME VALUE 'P1-CRITICAL' TO 'Critical'")
        op.execute("ALTER TYPE ticket_status RENAME VALUE 'Auto_Routed' TO 'Open'")
        op.execute("ALTER TYPE ticket_status RENAME VALUE 'In_Progress' TO 'In Progress'")

