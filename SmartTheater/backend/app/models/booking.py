"""
Booking, BookingItem, Payment, RefundRequest, and DiscountCode models.

Business rules enforced here:
- Booking total is computed server-side; never trusted from the client.
- Seat reservation uses ShowSeat.status with a DB unique constraint (temporary holds in Redis).
- Payment records track Razorpay order/payment IDs and signature verification.
- RefundRequest tracks customer refund workflow (Pending / Approved / Rejected).
"""

import uuid
import enum
from datetime import datetime, timezone
from sqlalchemy import (
    Column, String, Integer, Float, Boolean, DateTime,
    ForeignKey, Enum as SAEnum, Text
)
from sqlalchemy.orm import relationship

from app.db.session import Base


class BookingStatus(str, enum.Enum):
    pending = "Pending"
    confirmed = "Confirmed"
    cancelled = "Cancelled"
    expired = "Expired"


class DiscountCode(Base):
    """Promotional discount codes applicable to bookings."""
    __tablename__ = "discount_codes"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    theater_id = Column(String(36), ForeignKey("theaters.id", ondelete="SET NULL"), nullable=True, index=True)
    code = Column(String(50), unique=True, nullable=False, index=True)
    description = Column(String(255), nullable=True)
    discount_percent = Column(Float, nullable=True)
    discount_amount = Column(Float, nullable=True)
    max_discount = Column(Float, nullable=True)
    min_booking_amount = Column(Float, nullable=False, default=0.0)
    valid_from = Column(DateTime(timezone=True), nullable=True)
    valid_until = Column(DateTime(timezone=True), nullable=True)
    usage_limit = Column(Integer, nullable=True)
    times_used = Column(Integer, nullable=False, default=0)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    bookings = relationship("Booking", back_populates="discount_code")


class Booking(Base):
    __tablename__ = "bookings"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    reference = Column(String(30), unique=True, nullable=False, index=True)
    user_id = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    theater_id = Column(String(36), ForeignKey("theaters.id", ondelete="SET NULL"), nullable=True, index=True)
    booking_source = Column(String(20), nullable=False, default="online")  # online | counter
    qr_token = Column(String(80), unique=True, nullable=True, index=True)
    checked_in_at = Column(DateTime(timezone=True), nullable=True)
    checked_in_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status = Column(
        SAEnum(BookingStatus, name="booking_status", values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=BookingStatus.pending,
    )

    # Financial totals (computed by backend, never trusted from client)
    ticket_amount = Column(Float, nullable=False)        # sum of seat prices
    convenience_fee = Column(Float, nullable=False)      # flat booking fee
    gst_amount = Column(Float, nullable=False)           # GST on convenience fee
    discount_code_id = Column(String(36), ForeignKey("discount_codes.id"), nullable=True)
    discount_amount = Column(Float, nullable=False, default=0.0)
    total_amount = Column(Float, nullable=False)         # ticket_amount + fee + gst - discount

    # Customer contact for ticket delivery
    contact_email = Column(String(255), nullable=False)
    contact_mobile = Column(String(20), nullable=True)

    # Payment method info (no card numbers ever stored)
    payment_method = Column(String(50), nullable=True)   # "upi" | "card" | "netbanking"
    upi_id = Column(String(100), nullable=True)          # masked UPI VPA

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))
    cancelled_at = Column(DateTime(timezone=True), nullable=True)

    # Relationships
    user = relationship("User", back_populates="bookings", foreign_keys=[user_id])
    discount_code = relationship("DiscountCode", back_populates="bookings")
    items = relationship("BookingItem", back_populates="booking", cascade="all, delete-orphan")
    payment = relationship("Payment", back_populates="booking", uselist=False, cascade="all, delete-orphan")
    refund_requests = relationship("RefundRequest", back_populates="booking", cascade="all, delete-orphan")
    support_tickets = relationship("SupportTicket", back_populates="booking")


class BookingItem(Base):
    """One row per seat in a booking."""
    __tablename__ = "booking_items"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    booking_id = Column(String(36), ForeignKey("bookings.id"), nullable=False)
    show_id = Column(String(36), ForeignKey("shows.id"), nullable=False)
    seat_id = Column(String(36), ForeignKey("seats.id"), nullable=False)
    seat_label = Column(String(10), nullable=False)      # denormalized for display ("H7")
    seat_type = Column(String(20), nullable=False)       # denormalized ("premium")
    price = Column(Float, nullable=False)                # price at time of booking

    booking = relationship("Booking", back_populates="items")
    show = relationship("Show", back_populates="booking_items")
    seat = relationship("Seat")


class PaymentStatus(str, enum.Enum):
    pending = "Pending"
    success = "Success"
    failed = "Failed"
    refunded = "Refunded"


class Payment(Base):
    """
    Payment record linked 1:1 with a booking.
    Tracks Razorpay order/payment IDs and HMAC signature verification.
    """
    __tablename__ = "payments"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    booking_id = Column(String(36), ForeignKey("bookings.id"), unique=True, nullable=False)
    amount = Column(Float, nullable=False)
    currency = Column(String(10), nullable=False, default="INR")
    status = Column(
        SAEnum(PaymentStatus, name="payment_status", values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=PaymentStatus.pending,
    )
    razorpay_order_id = Column(String(100), nullable=True, index=True)
    razorpay_payment_id = Column(String(100), nullable=True, index=True)
    signature_verified = Column(Boolean, nullable=False, default=False)
    is_simulated = Column(Boolean, default=True)
    failure_reason = Column(String(255), nullable=True)
    # Razorpay Route split-settlement tracking (direct payout to theater linked bank account)
    transfer_id = Column(String(80), nullable=True, index=True)
    linked_account_id = Column(String(80), nullable=True)
    theater_share_amount = Column(Float, nullable=True)
    platform_fee_amount = Column(Float, nullable=True)
    settlement_status = Column(String(30), nullable=False, default="pending")  # pending | scheduled | processed | reversed | not_applicable
    settled_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))

    booking = relationship("Booking", back_populates="payment")


class RefundStatus(str, enum.Enum):
    pending = "Pending"
    approved = "Approved"
    rejected = "Rejected"


class RefundRequest(Base):
    """Tracks refund requests for cancelled or disputed bookings."""
    __tablename__ = "refund_requests"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    booking_id = Column(String(36), ForeignKey("bookings.id"), nullable=False, index=True)
    amount = Column(Float, nullable=False)
    status = Column(
        SAEnum(RefundStatus, name="refund_status", values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=RefundStatus.pending,
    )
    approved_by = Column(String(36), ForeignKey("users.id"), nullable=True)
    reason = Column(Text, nullable=True)
    flagged_for_review = Column(Boolean, nullable=False, default=False)
    razorpay_refund_id = Column(String(100), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))

    booking = relationship("Booking", back_populates="refund_requests")
    approver = relationship("User", foreign_keys=[approved_by])
