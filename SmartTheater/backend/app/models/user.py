"""
User, PasswordResetToken, and RevokedToken models.
Roles strictly follow the three SRS roles: Customer | Support Staff | Administrator
"""

import enum
import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, Enum as SAEnum, ForeignKey, Integer, JSON, String
from sqlalchemy.orm import relationship

from app.db.session import Base


class UserRole(str, enum.Enum):
    customer = "Customer"
    support_staff = "Support Staff"
    admin = "Administrator"
    super_admin = "Super Admin"
    theater_admin = "Theater Admin"
    theater_manager = "Theater Manager"
    booking_staff = "Booking Staff"
    ticket_validator = "Ticket Validator"


THEATER_SCOPED_ROLES = {
    UserRole.theater_admin,
    UserRole.theater_manager,
    UserRole.booking_staff,
    UserRole.ticket_validator,
}

SUPER_ADMIN_ROLES = {
    UserRole.admin,
    UserRole.super_admin,
}


class User(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    full_name = Column(String(120), nullable=False)
    email = Column(String(255), unique=True, nullable=False, index=True)
    mobile = Column(String(20), nullable=True)
    hashed_password = Column(String(255), nullable=False)
    role = Column(
        SAEnum(UserRole, name="user_role", values_callable=lambda obj: [e.value for e in obj]),
        nullable=False,
        default=UserRole.customer,
    )
    theater_id = Column(String(36), ForeignKey("theaters.id", ondelete="SET NULL"), nullable=True, index=True)
    is_active = Column(Boolean, default=True, nullable=False)
    failed_login_attempts = Column(Integer, nullable=False, default=0)
    locked_until = Column(DateTime(timezone=True), nullable=True)
    token_version = Column(Integer, nullable=False, default=1)
    grace_jti = Column(String(64), nullable=True)
    preferences = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    bookings = relationship(
        "Booking",
        back_populates="user",
        lazy="dynamic",
        foreign_keys="Booking.user_id",
    )
    theater = relationship("Theater", foreign_keys=[theater_id])
    support_tickets = relationship(
        "SupportTicket",
        back_populates="customer",
        lazy="dynamic",
        foreign_keys="SupportTicket.customer_id",
    )
    assigned_tickets = relationship(
        "SupportTicket",
        back_populates="assigned_staff",
        lazy="dynamic",
        foreign_keys="SupportTicket.assigned_staff_id",
    )


class PasswordResetToken(Base):
    """Stores hashed single-use password reset tokens with expiration."""
    __tablename__ = "password_reset_tokens"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(128), unique=True, nullable=False, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class RevokedToken(Base):
    """Stores revoked JWT JTIs for logout enforcement."""
    __tablename__ = "revoked_tokens"

    jti = Column(String(64), primary_key=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    revoked_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
