"""Administrator-only routes for managing Support Staff, Administrator, and Customer accounts."""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.dependencies import require_admin
from app.core.security import hash_password
from app.db.session import get_db
from app.models.booking import Booking, BookingStatus
from app.models.support_ticket import SupportTicket
from app.models.user import User, UserRole
from app.schemas import (
    AdminCustomerResponse,
    CustomerUpdateRequest,
    StaffCreateRequest,
    StaffUpdateRequest,
    UserResponse,
)
from app.services.activity_service import record_activity
from app.utils.pagination import paginate_query

router = APIRouter(prefix="/admin/staff", tags=["Admin Staff"])
customers_router = APIRouter(prefix="/admin/customers", tags=["Admin Customers"])


def _parse_srs_role(raw_role: str) -> UserRole:
    for member in UserRole:
        if member.value == raw_role:
            return member
    raise HTTPException(
        status_code=422,
        detail=f"Invalid role '{raw_role}'. Must be one of: {[r.value for r in UserRole]}",
    )


@router.post("", response_model=UserResponse, status_code=201)
def create_staff_user(
    payload: StaffCreateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: create a new user with an SRS role."""
    normalized_email = str(payload.email).strip().lower()
    if db.query(User).filter(func.lower(User.email) == normalized_email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    role_enum = _parse_srs_role(payload.role)
    user = User(
        full_name=payload.full_name,
        email=normalized_email,
        mobile=payload.mobile,
        hashed_password=hash_password(payload.password),
        role=role_enum,
        is_active=True,
    )
    db.add(user)
    db.flush()
    record_activity(
        db,
        actor=current_admin,
        action="staff.created",
        entity_type="user",
        entity_id=user.id,
        summary=f"Created {role_enum.value} account for {user.full_name} ({user.email})",
        details={"role": role_enum.value, "email": user.email},
    )
    db.commit()
    db.refresh(user)
    return user


@router.get("", response_model=List[UserResponse])
def list_staff_users(
    response: Response,
    role: Optional[str] = Query(None),
    is_active: Optional[bool] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: list users (filterable by SRS role, active status, and search)."""
    q = db.query(User)
    if role:
        q = q.filter(User.role == _parse_srs_role(role))
    if is_active is not None:
        q = q.filter(User.is_active == is_active)
    if search and search.strip():
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                User.full_name.ilike(term),
                User.email.ilike(term),
                User.mobile.ilike(term),
            )
        )
    return paginate_query(q.order_by(User.created_at.desc()), page=page, page_size=page_size, response=response)


@router.patch("/{user_id}", response_model=UserResponse)
def update_staff_user(
    user_id: str,
    payload: StaffUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: update user details, activate/deactivate, reset password, or change role."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    changes: dict[str, object] = {}
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
        changes["full_name"] = user.full_name
    if payload.mobile is not None:
        user.mobile = payload.mobile.strip()
        changes["mobile"] = user.mobile
    if payload.password:
        user.hashed_password = hash_password(payload.password)
        user.token_version = int(getattr(user, "token_version", 1) or 1) + 1
        user.grace_jti = None
        changes["password_reset"] = True
    if payload.role is not None:
        new_role = _parse_srs_role(payload.role)
        if user.id == current_admin.id and new_role != UserRole.admin:
            raise HTTPException(status_code=400, detail="Administrator cannot demote their own account.")
        user.role = new_role
        changes["role"] = user.role.value
    if payload.is_active is not None:
        if user.id == current_admin.id and payload.is_active is False:
            raise HTTPException(status_code=400, detail="Administrator cannot deactivate their own account.")
        user.is_active = payload.is_active
        changes["is_active"] = payload.is_active

    record_activity(
        db,
        actor=current_admin,
        action="staff.updated",
        entity_type="user",
        entity_id=user.id,
        summary=f"Updated account {user.full_name} ({user.email})",
        details=changes,
    )
    db.commit()
    db.refresh(user)
    return user


def _build_customer_summary(user: User, db: Session) -> AdminCustomerResponse:
    bookings_count = (
        db.query(func.count(Booking.id))
        .filter(Booking.user_id == user.id)
        .scalar()
        or 0
    )
    total_spent = (
        db.query(func.sum(Booking.total_amount))
        .filter(Booking.user_id == user.id, Booking.status == BookingStatus.confirmed)
        .scalar()
        or 0.0
    )
    tickets_count = (
        db.query(func.count(SupportTicket.id))
        .filter(SupportTicket.customer_id == user.id)
        .scalar()
        or 0
    )
    last_booking_at = (
        db.query(func.max(Booking.created_at))
        .filter(Booking.user_id == user.id)
        .scalar()
    )
    return AdminCustomerResponse(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        mobile=user.mobile,
        role=user.role.value if hasattr(user.role, "value") else str(user.role),
        is_active=bool(user.is_active),
        created_at=user.created_at,
        bookings_count=int(bookings_count),
        total_spent=round(float(total_spent), 2),
        tickets_count=int(tickets_count),
        last_booking_at=last_booking_at,
    )


@customers_router.get("", response_model=List[AdminCustomerResponse])
def list_customers(
    response: Response,
    is_active: Optional[bool] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: list customers with booking count, total spend, and ticket count."""
    q = db.query(User).filter(User.role == UserRole.customer)
    if is_active is not None:
        q = q.filter(User.is_active == is_active)
    if search and search.strip():
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                User.full_name.ilike(term),
                User.email.ilike(term),
                User.mobile.ilike(term),
            )
        )
    users = paginate_query(q.order_by(User.created_at.desc()), page=page, page_size=page_size, response=response)
    return [_build_customer_summary(u, db) for u in users]


@customers_router.get("/{customer_id}")
def get_customer_detail(
    customer_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: inspect customer profile, recent bookings, and support tickets."""
    user = db.query(User).filter(User.id == customer_id, User.role == UserRole.customer).first()
    if not user:
        raise HTTPException(status_code=404, detail="Customer not found.")
    summary = _build_customer_summary(user, db).model_dump()
    recent_bookings = (
        db.query(Booking)
        .filter(Booking.user_id == user.id)
        .order_by(Booking.created_at.desc())
        .limit(20)
        .all()
    )
    recent_tickets = (
        db.query(SupportTicket)
        .filter(SupportTicket.customer_id == user.id)
        .order_by(SupportTicket.created_at.desc())
        .limit(20)
        .all()
    )
    return {
        **summary,
        "recent_bookings": [
            {
                "id": b.id,
                "reference": b.reference,
                "status": b.status.value,
                "total_amount": b.total_amount,
                "created_at": b.created_at,
            }
            for b in recent_bookings
        ],
        "recent_tickets": [
            {
                "id": t.id,
                "reference": t.reference,
                "subject": t.subject,
                "status": t.status.value,
                "priority": t.priority.value,
                "category": (t.confirmed_category or t.category).value if (t.confirmed_category or t.category) else None,
                "created_at": t.created_at,
            }
            for t in recent_tickets
        ],
    }


@customers_router.patch("/{customer_id}", response_model=AdminCustomerResponse)
def update_customer(
    customer_id: str,
    payload: CustomerUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: edit customer profile details or activate/deactivate customer account."""
    user = db.query(User).filter(User.id == customer_id, User.role == UserRole.customer).first()
    if not user:
        raise HTTPException(status_code=404, detail="Customer not found.")

    changes: dict[str, object] = {}
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
        changes["full_name"] = user.full_name
    if payload.mobile is not None:
        user.mobile = payload.mobile.strip()
        changes["mobile"] = user.mobile
    if payload.is_active is not None:
        user.is_active = payload.is_active
        changes["is_active"] = payload.is_active

    record_activity(
        db,
        actor=current_admin,
        action="customer.updated",
        entity_type="customer",
        entity_id=user.id,
        summary=f"Updated customer {user.full_name} ({user.email})",
        details=changes,
    )
    db.commit()
    db.refresh(user)
    return _build_customer_summary(user, db)
