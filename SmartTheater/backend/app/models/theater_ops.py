"""
Theater operational models for P0/P1/P2 multi-tenant capabilities:
- TheaterPolicy: configurable per-theater cancellation, refund, reschedule, and booking policies
- TheaterBlackout: theater holidays, screen maintenance, and blackout date ranges
- UserNotification: in-app notifications for customers, theater owners, and staff
- TheaterAnnouncement: storefront announcements & promotional banners
- MovieReview: verified customer ratings & feedback tied to confirmed bookings
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)

from app.db.session import Base


class TheaterPolicy(Base):
    __tablename__ = "theater_policies"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    theater_id = Column(
        String(36),
        ForeignKey("theaters.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )
    cancellation_enabled = Column(Boolean, nullable=False, default=True)
    cancellation_cutoff_hours = Column(Integer, nullable=False, default=2)
    refund_percent_before_cutoff = Column(Float, nullable=False, default=100.0)
    reschedule_enabled = Column(Boolean, nullable=False, default=True)
    reschedule_cutoff_hours = Column(Integer, nullable=False, default=4)
    reschedule_fee = Column(Float, nullable=False, default=0.0)
    max_seats_per_booking = Column(Integer, nullable=False, default=10)
    convenience_fee = Column(Float, nullable=False, default=40.0)
    gst_rate = Column(Float, nullable=False, default=0.18)
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )


class TheaterBlackout(Base):
    __tablename__ = "theater_blackouts"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    theater_id = Column(
        String(36),
        ForeignKey("theaters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    screen_id = Column(
        String(36),
        ForeignKey("screens.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )  # NULL = whole theater blackout
    blackout_type = Column(String(30), nullable=False, default="holiday")  # holiday | maintenance | private_event
    title = Column(String(160), nullable=False)
    reason = Column(Text, nullable=True)
    start_date = Column(Date, nullable=False, index=True)
    end_date = Column(Date, nullable=False, index=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)


class UserNotification(Base):
    __tablename__ = "user_notifications"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    theater_id = Column(
        String(36),
        ForeignKey("theaters.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    category = Column(String(40), nullable=False, default="system")  # booking | refund | show | system | promo
    title = Column(String(180), nullable=False)
    message = Column(Text, nullable=False)
    link = Column(String(300), nullable=True)
    is_read = Column(Boolean, nullable=False, default=False, index=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False, index=True)


class TheaterAnnouncement(Base):
    __tablename__ = "theater_announcements"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    theater_id = Column(
        String(36),
        ForeignKey("theaters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    title = Column(String(180), nullable=False)
    message = Column(Text, nullable=False)
    badge = Column(String(40), nullable=True)  # e.g., "Offer", "Holiday", "Premiere"
    valid_until = Column(DateTime(timezone=True), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)


class MovieReview(Base):
    __tablename__ = "movie_reviews"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    movie_id = Column(
        String(36),
        ForeignKey("movies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    theater_id = Column(
        String(36),
        ForeignKey("theaters.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    booking_id = Column(
        String(36),
        ForeignKey("bookings.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    rating = Column(Integer, nullable=False)  # 1..5
    comment = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    __table_args__ = (
        UniqueConstraint("user_id", "movie_id", name="uq_user_movie_review"),
    )
