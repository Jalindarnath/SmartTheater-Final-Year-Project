"""
SupportTicket, TicketTransition, TicketActivity, and append-only ML/Rule/Feedback log models.

SupportTicket stores customer support requests with ML-predicted category,
deterministic routing (priority + department), SLA due timestamp, masked text,
summary, sentiment, extracted entities JSON, model version, and optional booking FK.

PredictionLog, RuleDecisionLog, and FeedbackLog are enforced as append-only at the ORM layer.
"""

import uuid
import enum
from datetime import datetime, timezone
from sqlalchemy import (
    Column, String, Float, Integer, DateTime, ForeignKey,
    Enum as SAEnum, Text, Boolean, JSON, event
)
from sqlalchemy.orm import relationship

from app.db.session import Base


class TicketCategory(str, enum.Enum):
    booking = "Booking"
    payment = "Payment"
    refund = "Refund"
    seating = "Seating"
    technical = "Technical Issues"
    discounts = "Discounts"


class TicketPriority(str, enum.Enum):
    p1_critical = "P1-CRITICAL"
    p2_high = "P2-HIGH"
    p3_medium = "P3-MEDIUM"
    p4_low = "P4-LOW"


class TicketStatus(str, enum.Enum):
    submitted = "Submitted"
    pii_sanitized = "PII_Sanitized"
    classified = "Classified"
    auto_routed = "Auto_Routed"
    manual_triage = "Manual_Triage"
    in_progress = "In_Progress"
    escalated = "Escalated"
    resolved = "Resolved"
    closed = "Closed"


class TicketSentiment(str, enum.Enum):
    positive = "Positive"
    neutral = "Neutral"
    negative = "Negative"


class SupportTicket(Base):
    __tablename__ = "support_tickets"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    reference = Column(String(20), unique=True, nullable=False, index=True)

    # Customer who submitted
    customer_id = Column(String(36), ForeignKey("users.id"), nullable=True)   # nullable for guests
    customer_email = Column(String(255), nullable=True)
    customer_name = Column(String(120), nullable=True)

    # Optional booking & theater linkage
    theater_id = Column(String(36), ForeignKey("theaters.id", ondelete="SET NULL"), nullable=True, index=True)
    booking_id = Column(String(36), ForeignKey("bookings.id"), nullable=True, index=True)
    related_booking_ref = Column(String(30), nullable=True)

    # Ticket content
    subject = Column(String(300), nullable=False)
    description = Column(Text, nullable=False)
    raw_text = Column(Text, nullable=True)
    masked_text = Column(Text, nullable=True)

    # ML & enrichment fields
    category = Column(
        SAEnum(TicketCategory, name="ticket_category", values_callable=lambda obj: [e.value for e in obj]),
        nullable=True,
    )
    confidence = Column(Float, nullable=True)
    confirmed_category = Column(
        SAEnum(TicketCategory, name="ticket_category", values_callable=lambda obj: [e.value for e in obj]),
        nullable=True,
    )
    summary = Column(Text, nullable=True)
    sentiment = Column(
        SAEnum(TicketSentiment, name="ticket_sentiment", values_callable=lambda obj: [e.value for e in obj]),
        nullable=True,
    )
    entities = Column(JSON, nullable=True)
    model_version = Column(String(50), nullable=True)

    # Routing & SLA (deterministic rules — separate from ML)
    priority = Column(
        SAEnum(TicketPriority, name="ticket_priority", values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=TicketPriority.p3_medium,
    )
    sla_due_at = Column(DateTime(timezone=True), nullable=True)
    sla_breached = Column(Boolean, nullable=False, default=False)
    assigned_department = Column(String(100), nullable=True)
    escalation_reason = Column(String(300), nullable=True)
    safety_critical = Column(Boolean, nullable=False, default=False)
    needs_staff_confirmation = Column(Boolean, nullable=False, default=False)
    ai_enrichment_unavailable = Column(Boolean, nullable=False, default=False)

    # Staff assignment
    assigned_staff_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    is_ai_reviewed = Column(Boolean, default=False)

    # Status
    status = Column(
        SAEnum(TicketStatus, name="ticket_status", values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=TicketStatus.submitted,
    )
    staff_response = Column(Text, nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)
    first_response_at = Column(DateTime(timezone=True), nullable=True)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))

    # Relationships
    customer = relationship("User", back_populates="support_tickets", foreign_keys=[customer_id])
    assigned_staff = relationship("User", back_populates="assigned_tickets", foreign_keys=[assigned_staff_id])
    booking = relationship("Booking", back_populates="support_tickets")
    transitions = relationship(
        "TicketTransition",
        back_populates="ticket",
        cascade="all, delete-orphan",
        order_by="TicketTransition.at",
    )
    activities = relationship(
        "TicketActivity",
        back_populates="ticket",
        cascade="all, delete-orphan",
        order_by="TicketActivity.created_at",
    )
    prediction_logs = relationship("PredictionLog", back_populates="ticket", cascade="all, delete-orphan")
    rule_decision_logs = relationship("RuleDecisionLog", back_populates="ticket", cascade="all, delete-orphan")
    feedback_logs = relationship("FeedbackLog", back_populates="ticket", cascade="all, delete-orphan")


class TicketTransition(Base):
    """Immutable record of every support ticket status transition."""
    __tablename__ = "ticket_transitions"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    ticket_id = Column(String(36), ForeignKey("support_tickets.id"), nullable=False, index=True)
    from_status = Column("from", String(50), nullable=True)
    to_status = Column("to", String(50), nullable=False)
    actor = Column(String(120), nullable=False)
    actor_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))
    reason = Column(Text, nullable=True)

    ticket = relationship("SupportTicket", back_populates="transitions")


class TicketActivity(Base):
    """Audit trail for support ticket events, assignments, category edits, and replies."""
    __tablename__ = "ticket_activities"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    ticket_id = Column(String(36), ForeignKey("support_tickets.id"), nullable=False)
    actor_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    actor_name = Column(String(120), nullable=True)
    action = Column(String(100), nullable=False)
    old_value = Column(String(300), nullable=True)
    new_value = Column(String(300), nullable=True)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    ticket = relationship("SupportTicket", back_populates="activities")


class PredictionLog(Base):
    """Append-only log of ML model category predictions."""
    __tablename__ = "prediction_logs"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    ticket_id = Column(String(36), ForeignKey("support_tickets.id"), nullable=False, index=True)
    model_version = Column(String(50), nullable=False)
    predicted_category = Column(String(50), nullable=True)
    confidence = Column(Float, nullable=True)
    all_scores = Column(JSON, nullable=True)
    masked_text = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))

    ticket = relationship("SupportTicket", back_populates="prediction_logs")


class RuleDecisionLog(Base):
    """Append-only log of deterministic routing and SLA rule evaluations."""
    __tablename__ = "rule_decision_logs"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    ticket_id = Column(String(36), ForeignKey("support_tickets.id"), nullable=False, index=True)
    category = Column(String(50), nullable=False)
    priority = Column(String(20), nullable=False)
    department = Column(String(100), nullable=False)
    escalation_reason = Column(String(300), nullable=True)
    matched_rules = Column(JSON, nullable=True)
    sla_hours = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))

    ticket = relationship("SupportTicket", back_populates="rule_decision_logs")


class FeedbackLog(Base):
    """Append-only log of human staff corrections to ML predictions (for retraining)."""
    __tablename__ = "feedback_logs"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    ticket_id = Column(String(36), ForeignKey("support_tickets.id"), nullable=False, index=True)
    masked_text = Column(Text, nullable=True)
    predicted_category = Column(String(50), nullable=True)
    confidence = Column(Float, nullable=True)
    corrected_category = Column(String(50), nullable=False)
    actor_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    actor_name = Column(String(120), nullable=True)
    reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))

    ticket = relationship("SupportTicket", back_populates="feedback_logs")


class StaffNotification(Base):
    """Notification queue record for duty staff / departments when urgent or escalated tickets arrive."""
    __tablename__ = "staff_notifications"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    ticket_id = Column(String(36), ForeignKey("support_tickets.id"), nullable=False, index=True)
    department = Column(String(100), nullable=True)
    staff_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    title = Column(String(200), nullable=False)
    message = Column(Text, nullable=False)
    priority = Column(String(20), nullable=True)
    is_read = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))


class RulesConfigVersion(Base):
    """Versioned history of ticket routing/escalation/SLA rules configurations."""
    __tablename__ = "rules_config_versions"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    version_number = Column(Integer, nullable=False)
    rules_json = Column(JSON, nullable=False)
    updated_by = Column(String(36), ForeignKey("users.id"), nullable=True)
    updated_by_name = Column(String(120), nullable=True)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))


def _reject_mutation(mapper, connection, target):
    raise ValueError(f"{target.__class__.__name__} is append-only and cannot be updated or deleted.")


for _append_only_model in (PredictionLog, RuleDecisionLog, FeedbackLog):
    event.listen(_append_only_model, "before_update", _reject_mutation)
    event.listen(_append_only_model, "before_delete", _reject_mutation)
