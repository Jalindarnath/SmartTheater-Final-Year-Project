"""Auth routes: register, login (with lockout), logout, profile, password reset."""

from datetime import datetime, timedelta, timezone
import hashlib
import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.api.dependencies import bearer_scheme, get_current_user
from app.core.config import settings
from app.core.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    needs_rehash,
    verify_password,
)
from app.db.session import get_db
from app.models.booking import Booking, RefundRequest
from app.models.support_ticket import SupportTicket
from app.models.user import (
    PasswordResetToken,
    RevokedToken,
    SUPER_ADMIN_ROLES,
    THEATER_SCOPED_ROLES,
    User,
    UserRole,
)
from app.models.theater import Theater
from app.utils.rate_limit import rate_limit_dependency
from app.schemas import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    ResetPasswordRequest,
    TokenResponse,
    TokenUserPayload,
    UserLoginRequest,
    UserPreferencesPayload,
    UserProfileUpdateRequest,
    UserRegisterRequest,
    UserResponse,
)
from app.services.email_service import send_email
from app.services.activity_service import record_activity

router = APIRouter(prefix="/auth", tags=["Authentication"])

MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15
RESET_TOKEN_MINUTES = 30


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _build_token_response(user: User) -> TokenResponse:
    theater = getattr(user, "theater", None)
    theater_id = user.theater_id
    theater_name = theater.name if theater else None
    theater_slug = theater.slug if theater else None
    token = create_access_token({
        "sub": user.id,
        "role": user.role.value,
        "theater_id": theater_id,
        "tv": int(user.token_version or 1),
    })
    return TokenResponse(
        access_token=token,
        user_id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=user.role.value,
        theater_id=theater_id,
        theater_name=theater_name,
        theater_slug=theater_slug,
        user=TokenUserPayload(
            user_id=user.id,
            full_name=user.full_name,
            email=user.email,
            role=user.role.value,
            theater_id=theater_id,
            theater_name=theater_name,
            theater_slug=theater_slug,
        ),
    )


@router.post("/register", response_model=TokenResponse, status_code=201)
def register(payload: UserRegisterRequest, db: Session = Depends(get_db)):
    """Register a new Customer account."""
    from sqlalchemy import func
    normalized_email = str(payload.email).strip().lower()
    if db.query(User).filter(func.lower(User.email) == normalized_email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    user = User(
        full_name=payload.full_name,
        email=normalized_email,
        mobile=payload.mobile,
        hashed_password=hash_password(payload.password),
        role=UserRole.customer,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return _build_token_response(user)


def _authenticate_user(payload: UserLoginRequest, db: Session) -> User:
    """Shared credential verification, lockout protection, and legacy hash upgrade."""
    from sqlalchemy import func
    now = datetime.now(timezone.utc)
    normalized_email = str(payload.email).strip().lower()
    user = db.query(User).filter(func.lower(User.email) == normalized_email).first()

    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    locked_until = _ensure_utc(user.locked_until)
    if locked_until and locked_until > now:
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail="Account temporarily locked due to too many failed login attempts. Try again later.",
        )

    if not verify_password(payload.password, user.hashed_password):
        user.failed_login_attempts = (user.failed_login_attempts or 0) + 1
        if user.failed_login_attempts >= MAX_FAILED_LOGINS:
            user.locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
            record_activity(
                db,
                actor=user,
                action="security.account_locked",
                entity_type="user",
                entity_id=user.id,
                summary=f"Account {user.email} locked for {LOCKOUT_MINUTES} min after {MAX_FAILED_LOGINS} failed logins",
                theater_id=user.theater_id,
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail="Account temporarily locked after 5 failed login attempts.",
            )
        db.commit()
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    user.failed_login_attempts = 0
    user.locked_until = None
    user.grace_jti = None
    if needs_rehash(user.hashed_password):
        user.hashed_password = hash_password(payload.password)
    db.commit()
    db.refresh(user)
    return user


@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("login", lambda: settings.RATELIMIT_LOGIN_PER_MIN, 60))],
)
def login(payload: UserLoginRequest, db: Session = Depends(get_db)):
    """
    Legacy central login endpoint kept for backwards compatibility and Support Desk.
    For strict portal isolation, use /auth/customer/login, /auth/theater/login,
    or /auth/super-admin/login.
    """
    user = _authenticate_user(payload, db)
    return _build_token_response(user)


@router.post(
    "/customer/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("login", lambda: settings.RATELIMIT_LOGIN_PER_MIN, 60))],
)
def customer_login(payload: UserLoginRequest, db: Session = Depends(get_db)):
    """Dedicated Customer login endpoint. Rejects theater/admin/staff accounts."""
    user = _authenticate_user(payload, db)
    if user.role != UserRole.customer:
        if user.role in THEATER_SCOPED_ROLES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This is a Theater account. Please sign in through the Theater Owner Login portal.",
            )
        if user.role in SUPER_ADMIN_ROLES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This is a Super Admin account. Please sign in through the Super Admin Login portal.",
            )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Please use your dedicated staff portal to sign in.",
        )
    return _build_token_response(user)


@router.post(
    "/theater/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("login", lambda: settings.RATELIMIT_LOGIN_PER_MIN, 60))],
)
def theater_login(payload: UserLoginRequest, db: Session = Depends(get_db)):
    """
    Dedicated Theater Owner / Manager / Staff login endpoint.
    Resolves and embeds the user's unique theater_id from the database (never from client input).
    """
    user = _authenticate_user(payload, db)
    if user.role not in THEATER_SCOPED_ROLES:
        if user.role == UserRole.customer:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Customer accounts cannot sign in to Theater Login. Please use the Customer Login page.",
            )
        if user.role in SUPER_ADMIN_ROLES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Super Admin accounts must use the Super Admin Login portal.",
            )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{user.role.value}' is not authorized for Theater Login.",
        )
    if not user.theater_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No theater is linked to this account. Contact the SmartTheater Super Admin.",
        )
    theater = db.query(Theater).filter(Theater.id == user.theater_id).first()
    if not theater:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="The theater linked to this account could not be found.",
        )
    if theater.status == "Suspended":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"'{theater.name}' is currently suspended. Contact SmartTheater Super Admin.",
        )
    return _build_token_response(user)


@router.post(
    "/super-admin/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("login", lambda: settings.RATELIMIT_LOGIN_PER_MIN, 60))],
)
def super_admin_login(payload: UserLoginRequest, db: Session = Depends(get_db)):
    """Dedicated Super Admin login endpoint for platform-wide governance."""
    user = _authenticate_user(payload, db)
    if user.role not in SUPER_ADMIN_ROLES:
        if user.role in THEATER_SCOPED_ROLES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Theater accounts must use the Theater Login portal.",
            )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Super Admin access required for this login portal.",
        )
    return _build_token_response(user)


@router.post("/logout")
def logout(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Revoke the current JWT access token."""
    payload = decode_access_token(credentials.credentials) if credentials else None
    jti = payload.get("jti") if payload else None
    exp_ts = payload.get("exp") if payload else None
    if jti:
        expires_at = (
            datetime.fromtimestamp(exp_ts, tz=timezone.utc)
            if exp_ts
            else datetime.now(timezone.utc) + timedelta(hours=24)
        )
        if not db.query(RevokedToken).filter(RevokedToken.jti == jti).first():
            db.add(RevokedToken(jti=jti, expires_at=expires_at))
            db.commit()
    return {"message": "Signed out successfully."}


@router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user)):
    """Return the currently authenticated user's profile."""
    return current_user


@router.patch("/me", response_model=UserResponse)
def update_me(
    payload: UserProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Update the authenticated user's own profile details."""
    if payload.full_name is not None:
        current_user.full_name = payload.full_name
    if payload.mobile is not None:
        current_user.mobile = payload.mobile
    db.commit()
    db.refresh(current_user)
    return current_user


@router.post(
    "/forgot-password",
    dependencies=[Depends(rate_limit_dependency("forgot_password", lambda: settings.RATELIMIT_FORGOT_PASSWORD_PER_HOUR, 3600))],
)
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """Initiate password reset flow without leaking account existence."""
    from sqlalchemy import func
    user = db.query(User).filter(func.lower(User.email) == str(payload.email).strip().lower(), User.is_active == True).first()
    if user:
        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        db.add(PasswordResetToken(
            id=str(uuid.uuid4()),
            user_id=user.id,
            token_hash=token_hash,
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=RESET_TOKEN_MINUTES),
        ))
        db.commit()
        send_email(
            to_email=user.email,
            subject="SmartTheater Password Reset",
            body=f"Use this token to reset your password (valid {RESET_TOKEN_MINUTES} min): {raw_token}",
        )
    return {"message": "If an account exists for that email, a password reset link has been sent."}


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    """Complete password reset using a valid single-use reset token."""
    now = datetime.now(timezone.utc)
    token_hash = hashlib.sha256(payload.token.encode("utf-8")).hexdigest()
    reset_rec = db.query(PasswordResetToken).filter(PasswordResetToken.token_hash == token_hash).first()

    if not reset_rec or reset_rec.used_at is not None or _ensure_utc(reset_rec.expires_at) <= now:
        raise HTTPException(status_code=400, detail="Invalid or expired password reset token.")

    user = db.query(User).filter(User.id == reset_rec.user_id, User.is_active == True).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found or inactive.")

    user.hashed_password = hash_password(payload.new_password)
    user.failed_login_attempts = 0
    user.locked_until = None
    user.grace_jti = None
    user.token_version = int(user.token_version or 1) + 1
    user.grace_jti = None
    reset_rec.used_at = now
    db.commit()
    return {"message": "Password reset successfully."}


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Change authenticated user's password (bcrypt cost 12) and optionally invalidate other active sessions."""
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")

    current_user.hashed_password = hash_password(payload.new_password)
    if payload.invalidate_other_sessions:
        tok_payload = decode_access_token(credentials.credentials) if credentials else None
        current_jti = tok_payload.get("jti") if tok_payload else None
        current_user.token_version = int(current_user.token_version or 1) + 1
        current_user.grace_jti = current_jti

    db.commit()
    db.refresh(current_user)
    new_token = create_access_token({
        "sub": current_user.id,
        "role": current_user.role.value,
        "theater_id": current_user.theater_id,
        "tv": int(current_user.token_version or 1),
    })
    return {
        "message": "Password changed successfully.",
        "other_sessions_invalidated": payload.invalidate_other_sessions,
        "access_token": new_token,
        "token_type": "bearer",
    }


@router.get("/me/preferences", response_model=UserPreferencesPayload)
def get_my_preferences(current_user: User = Depends(get_current_user)):
    """Return authenticated user's cinema & notification preferences."""
    saved = current_user.preferences or {}
    return UserPreferencesPayload(**saved)


@router.put("/me/preferences", response_model=UserPreferencesPayload)
def update_my_preferences(
    payload: UserPreferencesPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Persist authenticated user's cinema & notification preferences."""
    current_user.preferences = payload.model_dump()
    db.commit()
    db.refresh(current_user)
    return UserPreferencesPayload(**(current_user.preferences or {}))


def _build_customer_export(current_user: User, db: Session) -> dict:
    bookings = (
        db.query(Booking)
        .filter(Booking.user_id == current_user.id)
        .order_by(Booking.created_at.desc())
        .all()
    )
    tickets = (
        db.query(SupportTicket)
        .filter(SupportTicket.customer_id == current_user.id)
        .order_by(SupportTicket.created_at.desc())
        .all()
    )
    refunds = (
        db.query(RefundRequest)
        .join(Booking, Booking.id == RefundRequest.booking_id)
        .filter(Booking.user_id == current_user.id)
        .order_by(RefundRequest.created_at.desc())
        .all()
    )
    prefs = current_user.preferences or UserPreferencesPayload().model_dump()
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "user": {
            "id": current_user.id,
            "full_name": current_user.full_name,
            "email": current_user.email,
            "mobile": current_user.mobile,
            "role": current_user.role.value,
            "preferences": prefs,
            "created_at": current_user.created_at.isoformat() if current_user.created_at else None,
        },
        "preferences": prefs,
        "bookings": [
            {
                "id": b.id,
                "reference": b.reference,
                "status": b.status.value,
                "total_amount": b.total_amount,
                "contact_email": b.contact_email,
                "contact_mobile": b.contact_mobile,
                "created_at": b.created_at.isoformat() if b.created_at else None,
            }
            for b in bookings
        ],
        "refund_requests": [
            {
                "id": r.id,
                "booking_id": r.booking_id,
                "amount": r.amount,
                "status": r.status.value,
                "reason": r.reason,
                "decided_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in refunds
        ],
        "support_tickets": [
            {
                "id": t.id,
                "reference": t.reference,
                "subject": t.subject,
                "masked_text": t.masked_text,
                "category": t.category.value if t.category else None,
                "status": t.status.value,
                "priority": t.priority.value,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in tickets
        ],
    }


@router.get("/me/export")
def export_my_data_get(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Export authenticated customer's personal data, bookings, and support tickets (GET)."""
    return _build_customer_export(current_user, db)


@router.post("/me/export")
def export_my_data_post(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Export authenticated customer's personal data, bookings, and support tickets (POST)."""
    return _build_customer_export(current_user, db)


@router.delete("/me")
def delete_my_account(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Anonymize authenticated customer PII (right to erasure) and revoke active token,
    preserving anonymized booking/finance integrity and masked ticket records.
    """
    now = datetime.now(timezone.utc)
    uid = current_user.id

    current_user.full_name = "Deleted User"
    current_user.email = f"deleted-{uid}@anonymized.local"
    current_user.mobile = None
    current_user.preferences = None
    current_user.is_active = False

    # Clear raw PII from user's bookings contact fields & support tickets
    db.query(Booking).filter(Booking.user_id == uid).update(
        {
            Booking.contact_email: f"deleted-{uid}@anonymized.local",
            Booking.contact_mobile: None,
        },
        synchronize_session=False,
    )
    tickets = db.query(SupportTicket).filter(SupportTicket.customer_id == uid).all()
    for t in tickets:
        t.customer_name = "Deleted User"
        t.customer_email = None
        t.raw_text = None
        t.description = t.masked_text or "[REDACTED]"

    # Revoke active token
    payload = decode_access_token(credentials.credentials) if credentials else None
    jti = payload.get("jti") if payload else None
    exp_ts = payload.get("exp") if payload else None
    if jti and not db.query(RevokedToken).filter(RevokedToken.jti == jti).first():
        expires_at = datetime.fromtimestamp(exp_ts, tz=timezone.utc) if exp_ts else now + timedelta(hours=24)
        db.add(RevokedToken(jti=jti, expires_at=expires_at))

    db.commit()
    return {"message": "Account PII anonymized and signed out."}
