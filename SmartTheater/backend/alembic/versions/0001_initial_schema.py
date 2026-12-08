"""Initial SmartTheater PostgreSQL + pgvector schema

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-05 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from pgvector.sqlalchemy import Vector

revision: str = "0001_initial_schema"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

MOVIE_EMBEDDING_DIM = 384

user_role_enum = sa.Enum("customer", "support_staff", "admin", name="user_role")
seat_type_enum = sa.Enum("standard", "premium", "recliner", name="seat_type")
show_seat_status_enum = sa.Enum("available", "booked", "blocked", name="show_seat_status")
booking_status_enum = sa.Enum("Pending", "Confirmed", "Cancelled", "Expired", name="booking_status")
payment_status_enum = sa.Enum("Pending", "Success", "Failed", "Refunded", name="payment_status")
refund_status_enum = sa.Enum("Pending", "Approved", "Rejected", name="refund_status")
ticket_category_enum = sa.Enum(
    "Booking", "Payment", "Refund", "Seating", "Technical Issues", "Discounts",
    name="ticket_category",
)
ticket_priority_enum = sa.Enum("Low", "Medium", "High", "Critical", name="ticket_priority")
ticket_status_enum = sa.Enum("Open", "In Progress", "Resolved", "Closed", name="ticket_status")
ticket_sentiment_enum = sa.Enum("Positive", "Neutral", "Negative", name="ticket_sentiment")


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("CREATE EXTENSION IF NOT EXISTS vector")

    # 1. users
    op.create_table(
        "users",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("full_name", sa.String(length=120), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("mobile", sa.String(length=20), nullable=True),
        sa.Column("hashed_password", sa.String(length=255), nullable=False),
        sa.Column("role", user_role_enum, nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    # 2. movies
    op.create_table(
        "movies",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("genre", sa.String(length=100), nullable=True),
        sa.Column("language", sa.String(length=50), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("rating", sa.Float(), nullable=True),
        sa.Column("rating_count", sa.Integer(), nullable=True),
        sa.Column("certification", sa.String(length=20), nullable=True),
        sa.Column("director", sa.String(length=150), nullable=True),
        sa.Column("cast", sa.String(length=500), nullable=True),
        sa.Column("format", sa.String(length=50), nullable=True),
        sa.Column("poster_url", sa.String(length=500), nullable=True),
        sa.Column("trailer_url", sa.String(length=500), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=True),
        sa.Column("critics_choice", sa.Boolean(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_movies_title", "movies", ["title"], unique=False)

    # 3. movie_embeddings (pgvector)
    op.create_table(
        "movie_embeddings",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("movie_id", sa.String(length=36), sa.ForeignKey("movies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("embedding", Vector(MOVIE_EMBEDDING_DIM).with_variant(sa.JSON(), "sqlite"), nullable=False),
        sa.Column("model_name", sa.String(length=100), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_movie_embeddings_movie_id", "movie_embeddings", ["movie_id"], unique=True)

    # 4. theaters
    op.create_table(
        "theaters",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("location", sa.String(length=200), nullable=False),
        sa.Column("distance_km", sa.Float(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=True),
    )

    # 5. screens
    op.create_table(
        "screens",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("theater_id", sa.String(length=36), sa.ForeignKey("theaters.id"), nullable=False),
        sa.Column("screen_number", sa.Integer(), nullable=False),
        sa.Column("screen_format", sa.String(length=50), nullable=True),
        sa.Column("total_rows", sa.Integer(), nullable=False),
        sa.Column("total_cols", sa.Integer(), nullable=False),
    )

    # 6. seats
    op.create_table(
        "seats",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("screen_id", sa.String(length=36), sa.ForeignKey("screens.id"), nullable=False),
        sa.Column("row_label", sa.String(length=5), nullable=False),
        sa.Column("col_number", sa.Integer(), nullable=False),
        sa.Column("seat_label", sa.String(length=10), nullable=False),
        sa.Column("seat_type", seat_type_enum, nullable=False),
        sa.Column("is_accessible", sa.Boolean(), nullable=True),
        sa.UniqueConstraint("screen_id", "row_label", "col_number", name="uq_seat_position"),
    )

    # 7. shows
    op.create_table(
        "shows",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("movie_id", sa.String(length=36), sa.ForeignKey("movies.id"), nullable=False),
        sa.Column("screen_id", sa.String(length=36), sa.ForeignKey("screens.id"), nullable=False),
        sa.Column("show_datetime", sa.DateTime(timezone=True), nullable=False),
        sa.Column("standard_price", sa.Float(), nullable=False),
        sa.Column("premium_price", sa.Float(), nullable=False),
        sa.Column("convenience_fee", sa.Float(), nullable=False),
        sa.Column("gst_rate", sa.Float(), nullable=False),
        sa.Column("cancellation_cutoff_hours", sa.Integer(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=True),
        sa.Column("language", sa.String(length=50), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_shows_show_datetime", "shows", ["show_datetime"], unique=False)

    # 8. discount_codes
    op.create_table(
        "discount_codes",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("code", sa.String(length=50), nullable=False),
        sa.Column("description", sa.String(length=255), nullable=True),
        sa.Column("discount_percent", sa.Float(), nullable=True),
        sa.Column("discount_amount", sa.Float(), nullable=True),
        sa.Column("max_discount", sa.Float(), nullable=True),
        sa.Column("min_booking_amount", sa.Float(), nullable=False),
        sa.Column("valid_from", sa.DateTime(timezone=True), nullable=True),
        sa.Column("valid_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("usage_limit", sa.Integer(), nullable=True),
        sa.Column("times_used", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_discount_codes_code", "discount_codes", ["code"], unique=True)

    # 9. bookings
    op.create_table(
        "bookings",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("reference", sa.String(length=30), nullable=False),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("status", booking_status_enum, nullable=False),
        sa.Column("ticket_amount", sa.Float(), nullable=False),
        sa.Column("convenience_fee", sa.Float(), nullable=False),
        sa.Column("gst_amount", sa.Float(), nullable=False),
        sa.Column("discount_code_id", sa.String(length=36), sa.ForeignKey("discount_codes.id"), nullable=True),
        sa.Column("discount_amount", sa.Float(), nullable=False),
        sa.Column("total_amount", sa.Float(), nullable=False),
        sa.Column("contact_email", sa.String(length=255), nullable=False),
        sa.Column("contact_mobile", sa.String(length=20), nullable=True),
        sa.Column("payment_method", sa.String(length=50), nullable=True),
        sa.Column("upi_id", sa.String(length=100), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_bookings_reference", "bookings", ["reference"], unique=True)
    op.create_index("ix_bookings_user_id", "bookings", ["user_id"], unique=False)

    # 10. booking_items
    op.create_table(
        "booking_items",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("booking_id", sa.String(length=36), sa.ForeignKey("bookings.id"), nullable=False),
        sa.Column("show_id", sa.String(length=36), sa.ForeignKey("shows.id"), nullable=False),
        sa.Column("seat_id", sa.String(length=36), sa.ForeignKey("seats.id"), nullable=False),
        sa.Column("seat_label", sa.String(length=10), nullable=False),
        sa.Column("seat_type", sa.String(length=20), nullable=False),
        sa.Column("price", sa.Float(), nullable=False),
    )

    # 11. show_seats (Redis replaces locked_until)
    op.create_table(
        "show_seats",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("show_id", sa.String(length=36), sa.ForeignKey("shows.id"), nullable=False),
        sa.Column("seat_id", sa.String(length=36), sa.ForeignKey("seats.id"), nullable=False),
        sa.Column("status", show_seat_status_enum, nullable=False),
        sa.Column("booked_by_booking_id", sa.String(length=36), sa.ForeignKey("bookings.id"), nullable=True),
        sa.Column("price", sa.Float(), nullable=False),
        sa.UniqueConstraint("show_id", "seat_id", name="uq_show_seat"),
    )

    # 12. payments
    op.create_table(
        "payments",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("booking_id", sa.String(length=36), sa.ForeignKey("bookings.id"), nullable=False, unique=True),
        sa.Column("amount", sa.Float(), nullable=False),
        sa.Column("currency", sa.String(length=10), nullable=False),
        sa.Column("status", payment_status_enum, nullable=False),
        sa.Column("razorpay_order_id", sa.String(length=100), nullable=True),
        sa.Column("razorpay_payment_id", sa.String(length=100), nullable=True),
        sa.Column("signature_verified", sa.Boolean(), nullable=False),
        sa.Column("is_simulated", sa.Boolean(), nullable=True),
        sa.Column("failure_reason", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_payments_razorpay_order_id", "payments", ["razorpay_order_id"], unique=False)
    op.create_index("ix_payments_razorpay_payment_id", "payments", ["razorpay_payment_id"], unique=False)

    # 13. refund_requests
    op.create_table(
        "refund_requests",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("booking_id", sa.String(length=36), sa.ForeignKey("bookings.id"), nullable=False),
        sa.Column("amount", sa.Float(), nullable=False),
        sa.Column("status", refund_status_enum, nullable=False),
        sa.Column("approved_by", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_refund_requests_booking_id", "refund_requests", ["booking_id"], unique=False)

    # 14. support_tickets
    op.create_table(
        "support_tickets",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("reference", sa.String(length=20), nullable=False),
        sa.Column("customer_id", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("customer_email", sa.String(length=255), nullable=True),
        sa.Column("customer_name", sa.String(length=120), nullable=True),
        sa.Column("booking_id", sa.String(length=36), sa.ForeignKey("bookings.id"), nullable=True),
        sa.Column("related_booking_ref", sa.String(length=30), nullable=True),
        sa.Column("subject", sa.String(length=300), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("masked_text", sa.Text(), nullable=True),
        sa.Column("category", ticket_category_enum, nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("confirmed_category", ticket_category_enum, nullable=True),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("sentiment", ticket_sentiment_enum, nullable=True),
        sa.Column("entities", sa.JSON(), nullable=True),
        sa.Column("model_version", sa.String(length=50), nullable=True),
        sa.Column("priority", ticket_priority_enum, nullable=False),
        sa.Column("sla_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("assigned_department", sa.String(length=100), nullable=True),
        sa.Column("escalation_reason", sa.String(length=300), nullable=True),
        sa.Column("assigned_staff_id", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("is_ai_reviewed", sa.Boolean(), nullable=True),
        sa.Column("status", ticket_status_enum, nullable=False),
        sa.Column("staff_response", sa.Text(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("first_response_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_support_tickets_reference", "support_tickets", ["reference"], unique=True)
    op.create_index("ix_support_tickets_booking_id", "support_tickets", ["booking_id"], unique=False)

    # 15. ticket_transitions
    op.create_table(
        "ticket_transitions",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("ticket_id", sa.String(length=36), sa.ForeignKey("support_tickets.id"), nullable=False),
        sa.Column("from", sa.String(length=50), nullable=True),
        sa.Column("to", sa.String(length=50), nullable=False),
        sa.Column("actor", sa.String(length=120), nullable=False),
        sa.Column("actor_id", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
    )
    op.create_index("ix_ticket_transitions_ticket_id", "ticket_transitions", ["ticket_id"], unique=False)

    # 16. ticket_activities
    op.create_table(
        "ticket_activities",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("ticket_id", sa.String(length=36), sa.ForeignKey("support_tickets.id"), nullable=False),
        sa.Column("actor_id", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("actor_name", sa.String(length=120), nullable=True),
        sa.Column("action", sa.String(length=100), nullable=False),
        sa.Column("old_value", sa.String(length=300), nullable=True),
        sa.Column("new_value", sa.String(length=300), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )

    # 17. prediction_logs (append-only)
    op.create_table(
        "prediction_logs",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("ticket_id", sa.String(length=36), sa.ForeignKey("support_tickets.id"), nullable=False),
        sa.Column("model_version", sa.String(length=50), nullable=False),
        sa.Column("predicted_category", sa.String(length=50), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("all_scores", sa.JSON(), nullable=True),
        sa.Column("masked_text", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_prediction_logs_ticket_id", "prediction_logs", ["ticket_id"], unique=False)

    # 18. rule_decision_logs (append-only)
    op.create_table(
        "rule_decision_logs",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("ticket_id", sa.String(length=36), sa.ForeignKey("support_tickets.id"), nullable=False),
        sa.Column("category", sa.String(length=50), nullable=False),
        sa.Column("priority", sa.String(length=20), nullable=False),
        sa.Column("department", sa.String(length=100), nullable=False),
        sa.Column("escalation_reason", sa.String(length=300), nullable=True),
        sa.Column("matched_rules", sa.JSON(), nullable=True),
        sa.Column("sla_hours", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_rule_decision_logs_ticket_id", "rule_decision_logs", ["ticket_id"], unique=False)

    # 19. feedback_logs (append-only)
    op.create_table(
        "feedback_logs",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("ticket_id", sa.String(length=36), sa.ForeignKey("support_tickets.id"), nullable=False),
        sa.Column("predicted_category", sa.String(length=50), nullable=True),
        sa.Column("corrected_category", sa.String(length=50), nullable=False),
        sa.Column("actor_id", sa.String(length=36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("actor_name", sa.String(length=120), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_feedback_logs_ticket_id", "feedback_logs", ["ticket_id"], unique=False)


def downgrade() -> None:
    op.drop_table("feedback_logs")
    op.drop_table("rule_decision_logs")
    op.drop_table("prediction_logs")
    op.drop_table("ticket_activities")
    op.drop_table("ticket_transitions")
    op.drop_table("support_tickets")
    op.drop_table("refund_requests")
    op.drop_table("payments")
    op.drop_table("show_seats")
    op.drop_table("booking_items")
    op.drop_table("bookings")
    op.drop_table("discount_codes")
    op.drop_table("shows")
    op.drop_table("seats")
    op.drop_table("screens")
    op.drop_table("theaters")
    op.drop_table("movie_embeddings")
    op.drop_table("movies")
    op.drop_table("users")

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        for enum_type in (
            ticket_sentiment_enum,
            ticket_status_enum,
            ticket_priority_enum,
            ticket_category_enum,
            refund_status_enum,
            payment_status_enum,
            booking_status_enum,
            show_seat_status_enum,
            seat_type_enum,
            user_role_enum,
        ):
            enum_type.drop(bind, checkfirst=True)

