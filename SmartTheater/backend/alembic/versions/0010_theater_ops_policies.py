"""Add theater_policies, theater_blackouts, user_notifications, theater_announcements,
movie_reviews tables and activity_logs.theater_id column.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0010_theater_ops_policies"
down_revision: Union[str, Sequence[str], None] = "0009_multitenant_theater"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("activity_logs", sa.Column("theater_id", sa.String(length=36), nullable=True))
    op.create_index("ix_activity_logs_theater_id", "activity_logs", ["theater_id"])
    op.create_foreign_key(
        "fk_activity_logs_theater_id",
        "activity_logs",
        "theaters",
        ["theater_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.create_table(
        "theater_policies",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("theater_id", sa.String(length=36), sa.ForeignKey("theaters.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("cancellation_enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("cancellation_cutoff_hours", sa.Integer(), nullable=False, server_default="2"),
        sa.Column("refund_percent_before_cutoff", sa.Float(), nullable=False, server_default="100.0"),
        sa.Column("reschedule_enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("reschedule_cutoff_hours", sa.Integer(), nullable=False, server_default="4"),
        sa.Column("reschedule_fee", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("max_seats_per_booking", sa.Integer(), nullable=False, server_default="10"),
        sa.Column("convenience_fee", sa.Float(), nullable=False, server_default="40.0"),
        sa.Column("gst_rate", sa.Float(), nullable=False, server_default="0.18"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_theater_policies_theater_id", "theater_policies", ["theater_id"], unique=True)

    op.create_table(
        "theater_blackouts",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("theater_id", sa.String(length=36), sa.ForeignKey("theaters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("screen_id", sa.String(length=36), sa.ForeignKey("screens.id", ondelete="CASCADE"), nullable=True),
        sa.Column("blackout_type", sa.String(length=30), nullable=False, server_default="holiday"),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_theater_blackouts_theater_id", "theater_blackouts", ["theater_id"])
    op.create_index("ix_theater_blackouts_screen_id", "theater_blackouts", ["screen_id"])
    op.create_index("ix_theater_blackouts_start_date", "theater_blackouts", ["start_date"])
    op.create_index("ix_theater_blackouts_end_date", "theater_blackouts", ["end_date"])

    op.create_table(
        "user_notifications",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("theater_id", sa.String(length=36), sa.ForeignKey("theaters.id", ondelete="SET NULL"), nullable=True),
        sa.Column("category", sa.String(length=40), nullable=False, server_default="system"),
        sa.Column("title", sa.String(length=180), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("link", sa.String(length=300), nullable=True),
        sa.Column("is_read", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_user_notifications_user_id", "user_notifications", ["user_id"])
    op.create_index("ix_user_notifications_theater_id", "user_notifications", ["theater_id"])
    op.create_index("ix_user_notifications_is_read", "user_notifications", ["is_read"])
    op.create_index("ix_user_notifications_created_at", "user_notifications", ["created_at"])

    op.create_table(
        "theater_announcements",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("theater_id", sa.String(length=36), sa.ForeignKey("theaters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(length=180), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("badge", sa.String(length=40), nullable=True),
        sa.Column("valid_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_theater_announcements_theater_id", "theater_announcements", ["theater_id"])

    op.create_table(
        "movie_reviews",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("movie_id", sa.String(length=36), sa.ForeignKey("movies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("theater_id", sa.String(length=36), sa.ForeignKey("theaters.id", ondelete="SET NULL"), nullable=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("booking_id", sa.String(length=36), sa.ForeignKey("bookings.id", ondelete="SET NULL"), nullable=True),
        sa.Column("rating", sa.Integer(), nullable=False),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("user_id", "movie_id", name="uq_user_movie_review"),
    )
    op.create_index("ix_movie_reviews_movie_id", "movie_reviews", ["movie_id"])
    op.create_index("ix_movie_reviews_theater_id", "movie_reviews", ["theater_id"])
    op.create_index("ix_movie_reviews_user_id", "movie_reviews", ["user_id"])


def downgrade() -> None:
    op.drop_table("movie_reviews")
    op.drop_table("theater_announcements")
    op.drop_table("user_notifications")
    op.drop_table("theater_blackouts")
    op.drop_table("theater_policies")
    op.drop_constraint("fk_activity_logs_theater_id", "activity_logs", type_="foreignkey")
    op.drop_index("ix_activity_logs_theater_id", table_name="activity_logs")
    op.drop_column("activity_logs", "theater_id")
