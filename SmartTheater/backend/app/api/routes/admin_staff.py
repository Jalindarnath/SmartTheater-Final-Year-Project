"""Administrator-only routes for managing Support Staff and Administrator accounts."""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.api.dependencies import require_admin
from app.core.security import hash_password
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas import StaffCreateRequest, StaffUpdateRequest, UserResponse
from app.utils.pagination import paginate_query

router = APIRouter(prefix="/admin/staff", tags=["Admin Staff"])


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
    if db.query(User).filter(User.email == payload.email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    role_enum = _parse_srs_role(payload.role)
    user = User(
        full_name=payload.full_name,
        email=payload.email,
        mobile=payload.mobile,
        hashed_password=hash_password(payload.password),
        role=role_enum,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@router.get("", response_model=List[UserResponse])
def list_staff_users(
    response: Response,
    role: Optional[str] = Query(None),
    is_active: Optional[bool] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: list users (filterable by SRS role and active status)."""
    q = db.query(User)
    if role:
        q = q.filter(User.role == _parse_srs_role(role))
    if is_active is not None:
        q = q.filter(User.is_active == is_active)
    return paginate_query(q.order_by(User.created_at.desc()), page=page, page_size=page_size, response=response)


@router.patch("/{user_id}", response_model=UserResponse)
def update_staff_user(
    user_id: str,
    payload: StaffUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator: activate/deactivate user or change role."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    if payload.role is not None:
        user.role = _parse_srs_role(payload.role)
    if payload.is_active is not None:
        if user.id == current_admin.id and payload.is_active is False:
            raise HTTPException(status_code=400, detail="Administrator cannot deactivate their own account.")
        user.is_active = payload.is_active

    db.commit()
    db.refresh(user)
    return user

