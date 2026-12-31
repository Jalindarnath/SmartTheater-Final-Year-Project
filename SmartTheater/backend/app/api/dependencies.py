"""FastAPI dependencies for JWT authentication, logout revocation, and SRS RBAC."""

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.security import decode_access_token
from app.db.session import get_db
from app.models.user import (
    RevokedToken,
    SUPER_ADMIN_ROLES,
    THEATER_SCOPED_ROLES,
    User,
    UserRole,
)

bearer_scheme = HTTPBearer(auto_error=False)


def is_super_admin(user: User) -> bool:
    return user.role in SUPER_ADMIN_ROLES


def is_theater_scoped(user: User) -> bool:
    return user.role in THEATER_SCOPED_ROLES


def get_scoped_theater_id(
    user: User,
    requested_theater_id: str | None = None,
) -> str | None:
    """
    Resolve the effective theater_id scope for an authenticated user.
    - Super Admin / Administrator: may pass any requested_theater_id or None (platform-wide).
    - Theater-scoped roles: ALWAYS restricted to their own user.theater_id.
      Never trust a client-supplied theater_id that differs from user.theater_id.
    """
    if is_super_admin(user):
        return requested_theater_id
    if is_theater_scoped(user):
        if not user.theater_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No theater is assigned to this account.",
            )
        if requested_theater_id and requested_theater_id != user.theater_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: you cannot access another theater's data.",
            )
        return user.theater_id
    return requested_theater_id


def assert_theater_access(user: User, resource_theater_id: str | None) -> None:
    """Raise HTTP 403 if a theater-scoped user attempts to access a different theater's record."""
    if is_super_admin(user):
        return
    if is_theater_scoped(user):
        if not user.theater_id or resource_theater_id != user.theater_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: resource belongs to another theater.",
            )


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Extract and verify the JWT Bearer token, checking revocation and user status."""
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Include a Bearer token.",
        )

    payload = decode_access_token(credentials.credentials)
    if payload is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token.",
        )

    jti = payload.get("jti")
    if jti and db.query(RevokedToken).filter(RevokedToken.jti == jti).first():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has been revoked. Please sign in again.",
        )

    user_id: str | None = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token payload.")

    user = db.query(User).filter(User.id == user_id, User.is_active == True).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive.")

    token_ver = int(payload.get("tv", 1))
    current_ver = int(getattr(user, "token_version", 1) or 1)
    if token_ver < current_ver and (not jti or jti != getattr(user, "grace_jti", None)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session invalidated after password change. Please sign in again.",
        )

    return user


def get_optional_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User | None:
    """Return the authenticated user or None (for guest-capable endpoints)."""
    if credentials is None:
        return None
    try:
        return get_current_user(credentials, db)
    except HTTPException:
        return None


def require_staff(current_user: User = Depends(get_current_user)) -> User:
    """Require Support Staff, Theater Admin/Manager, or Super Admin access."""
    allowed = (
        UserRole.support_staff,
        UserRole.admin,
        UserRole.super_admin,
        UserRole.theater_admin,
        UserRole.theater_manager,
    )
    if current_user.role not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff or Administrator access required.",
        )
    return current_user


def require_super_admin(current_user: User = Depends(get_current_user)) -> User:
    """Require platform-wide Super Admin / Administrator role."""
    if current_user.role not in SUPER_ADMIN_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Super Administrator access required.",
        )
    return current_user


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    """Require Super Admin / Administrator or Theater Admin (strictly tenant-scoped in handlers)."""
    allowed = (UserRole.admin, UserRole.super_admin, UserRole.theater_admin)
    if current_user.role not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator or Theater Admin access required.",
        )
    return current_user


def require_theater_operator(current_user: User = Depends(get_current_user)) -> User:
    """Require Super Admin, Theater Admin, or Theater Manager."""
    allowed = (
        UserRole.admin,
        UserRole.super_admin,
        UserRole.theater_admin,
        UserRole.theater_manager,
    )
    if current_user.role not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Theater operator access required.",
        )
    return current_user


def require_booking_staff(current_user: User = Depends(get_current_user)) -> User:
    """Require permission to handle counter bookings."""
    allowed = (
        UserRole.admin,
        UserRole.super_admin,
        UserRole.theater_admin,
        UserRole.theater_manager,
        UserRole.booking_staff,
    )
    if current_user.role not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Booking staff access required.",
        )
    return current_user


def require_ticket_validator(current_user: User = Depends(get_current_user)) -> User:
    """Require permission to validate digital QR tickets."""
    allowed = (
        UserRole.admin,
        UserRole.super_admin,
        UserRole.theater_admin,
        UserRole.theater_manager,
        UserRole.booking_staff,
        UserRole.ticket_validator,
    )
    if current_user.role not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Ticket validator access required.",
        )
    return current_user
