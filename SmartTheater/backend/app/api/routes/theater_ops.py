"""
Theater Operations API routes covering P0/P1/P2 mandatory capabilities:
- Configurable theater policies (cancellation, refund %, reschedule, fees, max seats)
- Theater holidays, screen maintenance, and blackout dates
- Storefront announcements & promotional banners
- In-app notifications for customers, theater owners, and staff
- Daily closing financial reports (JSON & CSV)
- Payment transaction reconciliation
- Manual show lifecycle sweep trigger
- Operational monitoring status
- Verified customer movie ratings & reviews
"""

from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
import io
import uuid
from typing import List, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import (
    assert_theater_access,
    get_current_user,
    get_scoped_theater_id,
    is_theater_scoped,
    require_admin,
    require_booking_staff,
    require_super_admin,
    require_theater_operator,
)
from app.db.session import get_db
from app.models.booking import (
    Booking,
    BookingItem,
    BookingStatus,
    Payment,
    PaymentStatus,
    RefundRequest,
    RefundStatus,
)
from app.models.movie import Movie
from app.models.theater import Screen, Show, ShowSeat, ShowSeatStatus, Theater
from app.models.theater_ops import (
    MovieReview,
    TheaterAnnouncement,
    TheaterBlackout,
    TheaterPayoutAccount,
    UserNotification,
)
from app.utils.crypto import encrypt_text
from app.models.user import User
from app.services import seat_lock_service
from app.services.activity_service import record_activity
from app.services.lifecycle_service import (
    get_or_create_theater_policy,
    get_theater_policy_dict,
    sweep_show_lifecycle,
)
from app.services.notification_service import notify_user

admin_router = APIRouter(prefix="/admin", tags=["Theater Operations"])
public_router = APIRouter(tags=["Movies & Shows"])

IST = ZoneInfo("Asia/Kolkata")


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _csv_safe(value):
    s = "" if value is None else str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


# ── Schemas ───────────────────────────────────────────────────────────────────

class TheaterPolicyUpdateRequest(BaseModel):
    theater_id: Optional[str] = None
    cancellation_enabled: Optional[bool] = None
    cancellation_cutoff_hours: Optional[int] = Field(None, ge=0, le=168)
    refund_percent_before_cutoff: Optional[float] = Field(None, ge=0.0, le=100.0)
    reschedule_enabled: Optional[bool] = None
    reschedule_cutoff_hours: Optional[int] = Field(None, ge=0, le=168)
    reschedule_fee: Optional[float] = Field(None, ge=0.0)
    max_seats_per_booking: Optional[int] = Field(None, ge=1, le=20)
    convenience_fee: Optional[float] = Field(None, ge=0.0)
    gst_rate: Optional[float] = Field(None, ge=0.0, le=1.0)


class BlackoutCreateRequest(BaseModel):
    theater_id: Optional[str] = None
    screen_id: Optional[str] = None
    blackout_type: str = Field("holiday", pattern=r"^(holiday|maintenance|private_event)$")
    title: str = Field(..., min_length=2, max_length=160)
    reason: Optional[str] = None
    start_date: date
    end_date: date


class AnnouncementCreateRequest(BaseModel):
    theater_id: Optional[str] = None
    title: str = Field(..., min_length=2, max_length=180)
    message: str = Field(..., min_length=4, max_length=2000)
    badge: Optional[str] = Field(None, max_length=40)
    valid_until: Optional[datetime] = None


class AnnouncementUpdateRequest(BaseModel):
    title: Optional[str] = Field(None, min_length=2, max_length=180)
    message: Optional[str] = Field(None, min_length=4, max_length=2000)
    badge: Optional[str] = Field(None, max_length=40)
    valid_until: Optional[datetime] = None
    is_active: Optional[bool] = None


class MovieReviewCreateRequest(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    comment: Optional[str] = Field(None, max_length=1500)
    booking_id: Optional[str] = None


# ── 1. Configurable Theater Policies (P0) ────────────────────────────────────

@public_router.get("/theaters/{theater_id}/policy")
def get_public_theater_policy(theater_id: str, db: Session = Depends(get_db)):
    th = db.query(Theater).filter(Theater.id == theater_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Theater not found.")
    return get_theater_policy_dict(db, theater_id)


@admin_router.get("/policies")
def get_admin_theater_policy(
    theater_id: Optional[str] = Query(None),
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    if not scoped_tid:
        first_th = db.query(Theater).order_by(Theater.name.asc()).first()
        scoped_tid = first_th.id if first_th else None
    if not scoped_tid:
        raise HTTPException(status_code=404, detail="No theater found.")
    return get_theater_policy_dict(db, scoped_tid)


@admin_router.put("/policies")
def upsert_admin_theater_policy(
    payload: TheaterPolicyUpdateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_admin, payload.theater_id)
    if not scoped_tid:
        first_th = db.query(Theater).order_by(Theater.name.asc()).first()
        scoped_tid = first_th.id if first_th else None
    if not scoped_tid:
        raise HTTPException(status_code=400, detail="Specify theater_id to update policies.")

    th = db.query(Theater).filter(Theater.id == scoped_tid).first()
    if not th:
        raise HTTPException(status_code=404, detail="Theater not found.")

    policy = get_or_create_theater_policy(db, scoped_tid)
    updates = payload.model_dump(exclude_unset=True, exclude={"theater_id"})
    for key, val in updates.items():
        setattr(policy, key, val)

    record_activity(
        db,
        actor=current_admin,
        action="theater.policy_updated",
        entity_type="theater_policy",
        entity_id=policy.id,
        summary=f"Updated booking/refund policy for '{th.name}'",
        details=updates,
        theater_id=scoped_tid,
    )
    db.commit()
    return get_theater_policy_dict(db, scoped_tid)


# ── 2. Holidays, Maintenance & Blackout Dates (P1) ───────────────────────────

@admin_router.get("/blackouts")
def list_blackouts(
    theater_id: Optional[str] = Query(None),
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    q = db.query(TheaterBlackout).filter(TheaterBlackout.is_active == True)
    if scoped_tid:
        q = q.filter(TheaterBlackout.theater_id == scoped_tid)
    rows = q.order_by(TheaterBlackout.start_date.asc()).all()
    return [
        {
            "id": r.id,
            "theater_id": r.theater_id,
            "screen_id": r.screen_id,
            "blackout_type": r.blackout_type,
            "title": r.title,
            "reason": r.reason,
            "start_date": r.start_date.isoformat(),
            "end_date": r.end_date.isoformat(),
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


@admin_router.post("/blackouts", status_code=201)
def create_blackout(
    payload: BlackoutCreateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_admin, payload.theater_id)
    if not scoped_tid:
        raise HTTPException(status_code=422, detail="theater_id is required.")
    if payload.end_date < payload.start_date:
        raise HTTPException(status_code=422, detail="end_date must be on or after start_date.")
    if payload.screen_id:
        sc = db.query(Screen).filter(Screen.id == payload.screen_id).first()
        if not sc:
            raise HTTPException(status_code=404, detail="Screen not found.")
        assert_theater_access(current_admin, sc.theater_id)
        if sc.theater_id != scoped_tid:
            raise HTTPException(status_code=403, detail="Screen does not belong to the specified theater.")

    bo = TheaterBlackout(
        id=str(uuid.uuid4()),
        theater_id=scoped_tid,
        screen_id=payload.screen_id,
        blackout_type=payload.blackout_type,
        title=payload.title.strip(),
        reason=payload.reason,
        start_date=payload.start_date,
        end_date=payload.end_date,
        created_by=current_admin.id,
        is_active=True,
    )
    db.add(bo)
    record_activity(
        db,
        actor=current_admin,
        action="blackout.created",
        entity_type="theater_blackout",
        entity_id=bo.id,
        summary=f"Added {bo.blackout_type} blackout '{bo.title}' ({bo.start_date} to {bo.end_date})",
        theater_id=scoped_tid,
    )
    db.commit()
    return {
        "id": bo.id,
        "theater_id": bo.theater_id,
        "screen_id": bo.screen_id,
        "blackout_type": bo.blackout_type,
        "title": bo.title,
        "reason": bo.reason,
        "start_date": bo.start_date.isoformat(),
        "end_date": bo.end_date.isoformat(),
    }


@admin_router.delete("/blackouts/{blackout_id}")
def delete_blackout(
    blackout_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    bo = db.query(TheaterBlackout).filter(TheaterBlackout.id == blackout_id).first()
    if not bo:
        raise HTTPException(status_code=404, detail="Blackout not found.")
    assert_theater_access(current_admin, bo.theater_id)
    bo.is_active = False
    record_activity(
        db,
        actor=current_admin,
        action="blackout.removed",
        entity_type="theater_blackout",
        entity_id=bo.id,
        summary=f"Removed blackout '{bo.title}'",
        theater_id=bo.theater_id,
    )
    db.commit()
    return {"message": "Blackout removed.", "id": blackout_id}


# ── 3. Storefront Announcements & Promos (P2) ────────────────────────────────

@public_router.get("/theaters/slug/{slug}/announcements")
def list_public_announcements(slug: str, db: Session = Depends(get_db)):
    th = db.query(Theater).filter(Theater.slug == slug.strip().lower(), Theater.is_active == True).first()
    if not th:
        raise HTTPException(status_code=404, detail="Theater not found.")
    now = datetime.now(timezone.utc)
    rows = (
        db.query(TheaterAnnouncement)
        .filter(
            TheaterAnnouncement.theater_id == th.id,
            TheaterAnnouncement.is_active == True,
            (TheaterAnnouncement.valid_until.is_(None)) | (TheaterAnnouncement.valid_until >= now),
        )
        .order_by(TheaterAnnouncement.created_at.desc())
        .limit(10)
        .all()
    )
    return [
        {
            "id": r.id,
            "title": r.title,
            "message": r.message,
            "badge": r.badge,
            "valid_until": r.valid_until.isoformat() if r.valid_until else None,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


@admin_router.get("/announcements")
def list_admin_announcements(
    theater_id: Optional[str] = Query(None),
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    q = db.query(TheaterAnnouncement).order_by(TheaterAnnouncement.created_at.desc())
    if scoped_tid:
        q = q.filter(TheaterAnnouncement.theater_id == scoped_tid)
    return [
        {
            "id": r.id,
            "theater_id": r.theater_id,
            "title": r.title,
            "message": r.message,
            "badge": r.badge,
            "valid_until": r.valid_until.isoformat() if r.valid_until else None,
            "is_active": bool(r.is_active),
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in q.limit(50).all()
    ]


@admin_router.post("/announcements", status_code=201)
def create_announcement(
    payload: AnnouncementCreateRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_admin, payload.theater_id)
    if not scoped_tid:
        raise HTTPException(status_code=422, detail="theater_id is required.")
    ann = TheaterAnnouncement(
        id=str(uuid.uuid4()),
        theater_id=scoped_tid,
        title=payload.title.strip(),
        message=payload.message.strip(),
        badge=payload.badge.strip() if payload.badge else None,
        valid_until=_ensure_utc(payload.valid_until),
        is_active=True,
    )
    db.add(ann)
    record_activity(
        db,
        actor=current_admin,
        action="announcement.created",
        entity_type="theater_announcement",
        entity_id=ann.id,
        summary=f"Published storefront announcement '{ann.title}'",
        theater_id=scoped_tid,
    )
    db.commit()
    return {
        "id": ann.id,
        "theater_id": ann.theater_id,
        "title": ann.title,
        "message": ann.message,
        "badge": ann.badge,
        "valid_until": ann.valid_until.isoformat() if ann.valid_until else None,
        "is_active": True,
    }


@admin_router.delete("/announcements/{ann_id}")
def delete_announcement(
    ann_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    ann = db.query(TheaterAnnouncement).filter(TheaterAnnouncement.id == ann_id).first()
    if not ann:
        raise HTTPException(status_code=404, detail="Announcement not found.")
    assert_theater_access(current_admin, ann.theater_id)
    ann.is_active = False
    db.commit()
    return {"message": "Announcement removed.", "id": ann_id}


# ── 4. In-App Notifications (P1) ─────────────────────────────────────────────

@public_router.get("/notifications")
def list_my_notifications(
    unread_only: bool = Query(False),
    limit: int = Query(30, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(UserNotification).filter(UserNotification.user_id == current_user.id)
    unread_count = q.filter(UserNotification.is_read == False).count()
    if unread_only:
        q = q.filter(UserNotification.is_read == False)
    rows = q.order_by(UserNotification.created_at.desc()).limit(limit).all()
    return {
        "unread_count": unread_count,
        "items": [
            {
                "id": n.id,
                "category": n.category,
                "title": n.title,
                "message": n.message,
                "link": n.link,
                "is_read": bool(n.is_read),
                "created_at": n.created_at.isoformat() if n.created_at else None,
            }
            for n in rows
        ],
    }


@public_router.patch("/notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    n = (
        db.query(UserNotification)
        .filter(UserNotification.id == notification_id, UserNotification.user_id == current_user.id)
        .first()
    )
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found.")
    n.is_read = True
    db.commit()
    return {"id": n.id, "is_read": True}


@public_router.post("/notifications/read-all")
def mark_all_notifications_read(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    updated = (
        db.query(UserNotification)
        .filter(UserNotification.user_id == current_user.id, UserNotification.is_read == False)
        .update({"is_read": True}, synchronize_session=False)
    )
    db.commit()
    return {"marked_read": int(updated)}


# ── 5. Daily Closing Report (P1) ─────────────────────────────────────────────

def _build_daily_closing_report(db: Session, target_date: date, theater_id: Optional[str]) -> dict:
    day_start_utc = datetime(target_date.year, target_date.month, target_date.day, tzinfo=IST).astimezone(timezone.utc)
    day_end_utc = day_start_utc + timedelta(days=1)

    bk_q = (
        db.query(Booking)
        .options(joinedload(Booking.items), joinedload(Booking.payment))
        .filter(Booking.created_at >= day_start_utc, Booking.created_at < day_end_utc)
    )
    if theater_id:
        bk_q = bk_q.filter(Booking.theater_id == theater_id)
    bookings = bk_q.all()

    confirmed = [b for b in bookings if b.status == BookingStatus.confirmed]
    cancelled = [b for b in bookings if b.status == BookingStatus.cancelled]
    expired = [b for b in bookings if b.status == BookingStatus.expired]

    online_confirmed = [b for b in confirmed if (b.booking_source or "online") == "online"]
    counter_confirmed = [b for b in confirmed if (b.booking_source or "online") == "counter"]

    by_method: dict[str, dict] = {}
    for b in confirmed:
        m = (b.payment_method or "unknown").lower()
        bucket = by_method.setdefault(m, {"count": 0, "amount": 0.0})
        bucket["count"] += 1
        bucket["amount"] = round(bucket["amount"] + float(b.total_amount or 0), 2)

    refund_q = (
        db.query(func.sum(RefundRequest.amount))
        .join(Booking, Booking.id == RefundRequest.booking_id)
        .filter(
            RefundRequest.status == RefundStatus.approved,
            RefundRequest.reviewed_at >= day_start_utc,
            RefundRequest.reviewed_at < day_end_utc,
        )
    )
    if theater_id:
        refund_q = refund_q.filter(Booking.theater_id == theater_id)
    refunds_approved = round(float(refund_q.scalar() or 0.0), 2)

    gross_sales = round(sum(float(b.total_amount or 0) for b in confirmed), 2)
    ticket_sales = round(sum(float(b.ticket_amount or 0) for b in confirmed), 2)
    convenience_fees = round(sum(float(b.convenience_fee or 0) for b in confirmed), 2)
    gst_collected = round(sum(float(b.gst_amount or 0) for b in confirmed), 2)
    discounts_given = round(sum(float(b.discount_amount or 0) for b in confirmed), 2)
    tickets_sold = sum(len(b.items or []) for b in confirmed)
    checked_in_count = sum(1 for b in confirmed if b.checked_in_at is not None)

    return {
        "report_date": target_date.isoformat(),
        "timezone": "Asia/Kolkata",
        "theater_id": theater_id,
        "confirmed_bookings": len(confirmed),
        "cancelled_bookings": len(cancelled),
        "expired_bookings": len(expired),
        "tickets_sold": tickets_sold,
        "qr_checked_in": checked_in_count,
        "online": {
            "bookings": len(online_confirmed),
            "amount": round(sum(float(b.total_amount or 0) for b in online_confirmed), 2),
        },
        "counter": {
            "bookings": len(counter_confirmed),
            "amount": round(sum(float(b.total_amount or 0) for b in counter_confirmed), 2),
        },
        "payment_methods": by_method,
        "ticket_sales": ticket_sales,
        "convenience_fees": convenience_fees,
        "gst_collected": gst_collected,
        "discounts_given": discounts_given,
        "gross_sales": gross_sales,
        "refunds_approved": refunds_approved,
        "net_closing_total": round(max(0.0, gross_sales - refunds_approved), 2),
    }


@admin_router.get("/reports/daily-closing")
def get_daily_closing_report(
    report_date: Optional[date] = Query(None, alias="date"),
    theater_id: Optional[str] = Query(None),
    format: str = Query("json", pattern=r"^(json|csv)$"),
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    target = report_date or datetime.now(IST).date()
    report = _build_daily_closing_report(db, target, scoped_tid)
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["metric", "value"])
        for k, v in report.items():
            if isinstance(v, dict):
                w.writerow([k, _csv_safe(str(v))])
            else:
                w.writerow([k, _csv_safe(v)])
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="daily_closing_{target.isoformat()}.csv"'},
        )
    return report


# ── 6. Payment Gateway Reconciliation (P0) ───────────────────────────────────

@admin_router.post("/payments/reconcile")
def reconcile_payments(
    theater_id: Optional[str] = Query(None),
    stale_minutes: int = Query(15, ge=5, le=1440),
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """
    Reconcile abandoned Pending payments, expired Redis seat holds, and captured-but-cancelled
    bookings missing a RefundRequest. Strictly tenant-scoped for Theater Admins.
    """
    scoped_tid = get_scoped_theater_id(current_admin, theater_id)
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=stale_minutes)

    expired_seats = seat_lock_service.reconcile_expired_show_seats(db)

    stale_q = (
        db.query(Payment)
        .join(Booking, Booking.id == Payment.booking_id)
        .filter(Payment.status == PaymentStatus.pending, Payment.created_at < cutoff)
    )
    if scoped_tid:
        stale_q = stale_q.filter(Booking.theater_id == scoped_tid)
    stale_payments = stale_q.all()
    marked_failed = 0
    for pay in stale_payments:
        bk = db.query(Booking).filter(Booking.id == pay.booking_id).first()
        if bk and bk.status in (BookingStatus.expired, BookingStatus.cancelled):
            pay.status = PaymentStatus.failed
            pay.failure_reason = pay.failure_reason or "Abandoned checkout reconciled as failed"
            marked_failed += 1

    # Detect captured payments linked to cancelled/expired bookings without any RefundRequest
    orphan_q = (
        db.query(Booking)
        .join(Payment, Payment.booking_id == Booking.id)
        .filter(
            Payment.status == PaymentStatus.success,
            Booking.status.in_([BookingStatus.cancelled, BookingStatus.expired]),
        )
    )
    if scoped_tid:
        orphan_q = orphan_q.filter(Booking.theater_id == scoped_tid)
    flagged_refunds = 0
    for bk in orphan_q.all():
        exists = db.query(RefundRequest.id).filter(RefundRequest.booking_id == bk.id).first()
        if not exists:
            db.add(RefundRequest(
                id=str(uuid.uuid4()),
                booking_id=bk.id,
                amount=max(0.0, round(float(bk.ticket_amount or 0) - float(bk.discount_amount or 0), 2)),
                status=RefundStatus.pending,
                flagged_for_review=True,
                reason="Auto-flagged by payment reconciliation: captured payment on cancelled/expired booking.",
            ))
            flagged_refunds += 1

    record_activity(
        db,
        actor=current_admin,
        action="payment.reconciled",
        entity_type="payment",
        entity_id=scoped_tid or "platform",
        summary=(
            f"Reconciled payments: {marked_failed} abandoned marked failed, "
            f"{flagged_refunds} refund reviews flagged, {expired_seats} locks freed"
        ),
        theater_id=scoped_tid,
    )
    db.commit()
    return {
        "expired_seat_locks_freed": int(expired_seats),
        "abandoned_payments_marked_failed": marked_failed,
        "missing_refunds_flagged": flagged_refunds,
        "stale_minutes": stale_minutes,
        "theater_id": scoped_tid,
    }


# ── 7. Manual Show Lifecycle Sweep (P1) ──────────────────────────────────────

@admin_router.post("/shows/lifecycle-sweep")
def trigger_show_lifecycle_sweep(
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    result = sweep_show_lifecycle(db)
    return result


# ── 8. Operational Monitoring Status (P2) ────────────────────────────────────

@admin_router.get("/ops/status")
def get_ops_monitoring_status(
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    redis_ok = seat_lock_service.is_redis_healthy()
    pending_refunds = db.query(func.count(RefundRequest.id)).filter(RefundRequest.status == RefundStatus.pending).scalar() or 0
    pending_theaters = db.query(func.count(Theater.id)).filter(Theater.status == "Pending").scalar() or 0
    stale_cutoff = datetime.now(timezone.utc) - timedelta(minutes=15)
    stale_payments = (
        db.query(func.count(Payment.id))
        .filter(Payment.status == PaymentStatus.pending, Payment.created_at < stale_cutoff)
        .scalar()
        or 0
    )
    return {
        "status": "healthy" if redis_ok else "degraded",
        "redis_connected": redis_ok,
        "counts": {
            "theaters": int(db.query(func.count(Theater.id)).scalar() or 0),
            "pending_theater_approvals": int(pending_theaters),
            "movies": int(db.query(func.count(Movie.id)).scalar() or 0),
            "active_shows": int(db.query(func.count(Show.id)).filter(Show.show_status == "Active").scalar() or 0),
            "confirmed_bookings": int(db.query(func.count(Booking.id)).filter(Booking.status == BookingStatus.confirmed).scalar() or 0),
            "pending_refund_requests": int(pending_refunds),
            "stale_pending_payments": int(stale_payments),
            "users": int(db.query(func.count(User.id)).scalar() or 0),
        },
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }


# ── 9. Verified Customer Movie Reviews & Ratings (P2) ────────────────────────

@public_router.get("/movies/{movie_id}/reviews")
def list_movie_reviews(movie_id: str, db: Session = Depends(get_db)):
    movie = db.query(Movie).filter(Movie.id == movie_id).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")
    rows = (
        db.query(MovieReview, User.full_name)
        .join(User, User.id == MovieReview.user_id)
        .filter(MovieReview.movie_id == movie_id)
        .order_by(MovieReview.created_at.desc())
        .limit(50)
        .all()
    )
    return {
        "movie_id": movie_id,
        "average_rating": movie.rating,
        "rating_count": movie.rating_count or 0,
        "reviews": [
            {
                "id": rev.id,
                "user_name": uname,
                "rating": rev.rating,
                "comment": rev.comment,
                "verified_booking": bool(rev.booking_id),
                "created_at": rev.created_at.isoformat() if rev.created_at else None,
            }
            for rev, uname in rows
        ],
    }


@public_router.post("/movies/{movie_id}/reviews", status_code=201)
def create_or_update_movie_review(
    movie_id: str,
    payload: MovieReviewCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    movie = db.query(Movie).filter(Movie.id == movie_id).first()
    if not movie:
        raise HTTPException(status_code=404, detail="Movie not found.")

    # Verify customer has a confirmed booking for this movie
    verified_bk = (
        db.query(Booking)
        .join(BookingItem, BookingItem.booking_id == Booking.id)
        .join(Show, Show.id == BookingItem.show_id)
        .filter(
            Booking.user_id == current_user.id,
            Booking.status == BookingStatus.confirmed,
            Show.movie_id == movie_id,
        )
        .first()
    )
    if not verified_bk:
        raise HTTPException(
            status_code=403,
            detail="Only customers with a confirmed booking for this movie can submit a rating.",
        )

    existing = (
        db.query(MovieReview)
        .filter(MovieReview.user_id == current_user.id, MovieReview.movie_id == movie_id)
        .first()
    )
    if existing:
        existing.rating = payload.rating
        existing.comment = payload.comment
        existing.booking_id = verified_bk.id
        existing.theater_id = verified_bk.theater_id
        review = existing
    else:
        review = MovieReview(
            id=str(uuid.uuid4()),
            movie_id=movie_id,
            theater_id=verified_bk.theater_id,
            user_id=current_user.id,
            booking_id=verified_bk.id,
            rating=payload.rating,
            comment=payload.comment,
        )
        db.add(review)
    db.flush()

    avg_5, cnt = (
        db.query(func.avg(MovieReview.rating), func.count(MovieReview.id))
        .filter(MovieReview.movie_id == movie_id)
        .first()
    )
    # Convert 1–5 star scale cleanly to /10 display rating on Movie
    movie.rating = round(float(avg_5 or 0) * 2.0, 1) if cnt else movie.rating
    movie.rating_count = int(cnt or 0)
    db.commit()
    return {
        "id": review.id,
        "movie_id": movie_id,
        "rating": review.rating,
        "comment": review.comment,
        "verified_booking": True,
        "movie_average_rating": movie.rating,
        "movie_rating_count": movie.rating_count,
    }


# ── 10. Theater Bank Payout Accounts & Razorpay Route Settlements ─────────────

class PayoutAccountUpsertRequest(BaseModel):
    theater_id: Optional[str] = None
    account_holder_name: str = Field(..., min_length=2, max_length=160)
    bank_name: str = Field(..., min_length=2, max_length=120)
    account_number: Optional[str] = Field(None, pattern=r"^\d{6,20}$")
    ifsc_code: str = Field(..., pattern=r"^[A-Za-z]{4}0[A-Za-z0-9]{6}$")
    upi_vpa: Optional[str] = Field(None, max_length=100)
    razorpay_linked_account_id: Optional[str] = Field(None, max_length=80)
    platform_commission_percent: Optional[float] = Field(None, ge=0.0, le=50.0)
    settlement_enabled: Optional[bool] = None


class PayoutKycUpdateRequest(BaseModel):
    kyc_status: str = Field(..., pattern=r"^(Pending|Verified|Rejected)$")


def _mask_account_number(acc: str) -> str:
    digits = "".join(ch for ch in (acc or "") if ch.isdigit())
    if len(digits) <= 4:
        return "X" * len(digits)
    return ("X" * (len(digits) - 4)) + digits[-4:]


def _serialize_payout(row: TheaterPayoutAccount) -> dict:
    return {
        "id": row.id,
        "theater_id": row.theater_id,
        "account_holder_name": row.account_holder_name,
        "bank_name": row.bank_name,
        "account_number_masked": row.account_number_masked,
        "ifsc_code": row.ifsc_code,
        "upi_vpa": row.upi_vpa,
        "razorpay_linked_account_id": row.razorpay_linked_account_id,
        "platform_commission_percent": float(row.platform_commission_percent or 0.0),
        "kyc_status": row.kyc_status,
        "settlement_enabled": bool(row.settlement_enabled),
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


@admin_router.get("/payout-account")
def get_payout_account(
    theater_id: Optional[str] = Query(None),
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    if not scoped_tid:
        first_th = db.query(Theater).order_by(Theater.name.asc()).first()
        scoped_tid = first_th.id if first_th else None
    if not scoped_tid:
        raise HTTPException(status_code=404, detail="No theater found.")

    row = db.query(TheaterPayoutAccount).filter(TheaterPayoutAccount.theater_id == scoped_tid).first()
    pay_q = (
        db.query(
            func.sum(Payment.theater_share_amount),
            func.sum(Payment.platform_fee_amount),
            func.count(Payment.id),
        )
        .join(Booking, Booking.id == Payment.booking_id)
        .filter(
            Booking.theater_id == scoped_tid,
            Payment.status == PaymentStatus.success,
        )
    ).first()
    return {
        "theater_id": scoped_tid,
        "configured": row is not None,
        "account": _serialize_payout(row) if row else None,
        "summary": {
            "total_theater_share": round(float(pay_q[0] or 0.0), 2),
            "total_platform_fee": round(float(pay_q[1] or 0.0), 2),
            "successful_payments": int(pay_q[2] or 0),
        },
    }


@admin_router.put("/payout-account")
def upsert_payout_account(
    payload: PayoutAccountUpsertRequest,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    scoped_tid = get_scoped_theater_id(current_admin, payload.theater_id)
    if not scoped_tid:
        raise HTTPException(status_code=422, detail="theater_id is required.")

    th = db.query(Theater).filter(Theater.id == scoped_tid).first()
    if not th:
        raise HTTPException(status_code=404, detail="Theater not found.")

    existing = db.query(TheaterPayoutAccount).filter(TheaterPayoutAccount.theater_id == scoped_tid).first()
    if not existing and not payload.account_number:
        raise HTTPException(status_code=422, detail="account_number is required when setting up bank payout details.")

    if existing:
        new_holder = payload.account_holder_name.strip()
        new_bank = payload.bank_name.strip()
        new_ifsc = payload.ifsc_code.strip().upper()
        new_upi = payload.upi_vpa.strip() if payload.upi_vpa else None
        new_linked = (
            payload.razorpay_linked_account_id.strip() if payload.razorpay_linked_account_id else None
        )
        bank_details_changed = (
            bool(payload.account_number)
            or new_holder != existing.account_holder_name
            or new_bank != existing.bank_name
            or new_ifsc != existing.ifsc_code
            or new_upi != existing.upi_vpa
            or new_linked != existing.razorpay_linked_account_id
        )
        existing.account_holder_name = new_holder
        existing.bank_name = new_bank
        if payload.account_number:
            existing.account_number_encrypted = encrypt_text(payload.account_number.strip())
            existing.account_number_masked = _mask_account_number(payload.account_number.strip())
        existing.ifsc_code = new_ifsc
        existing.upi_vpa = new_upi
        existing.razorpay_linked_account_id = new_linked
        if bank_details_changed and is_theater_scoped(current_admin):
            existing.kyc_status = "Pending"  # Re-verify on any bank or routing change
        if payload.settlement_enabled is not None:
            existing.settlement_enabled = payload.settlement_enabled
        if not is_theater_scoped(current_admin) and payload.platform_commission_percent is not None:
            existing.platform_commission_percent = payload.platform_commission_percent
        row = existing
    else:
        acc_num = payload.account_number.strip()
        row = TheaterPayoutAccount(
            id=str(uuid.uuid4()),
            theater_id=scoped_tid,
            account_holder_name=payload.account_holder_name.strip(),
            bank_name=payload.bank_name.strip(),
            account_number_encrypted=encrypt_text(acc_num),
            account_number_masked=_mask_account_number(acc_num),
            ifsc_code=payload.ifsc_code.strip().upper(),
            upi_vpa=payload.upi_vpa.strip() if payload.upi_vpa else None,
            razorpay_linked_account_id=(
                payload.razorpay_linked_account_id.strip() if payload.razorpay_linked_account_id else None
            ),
            platform_commission_percent=(
                payload.platform_commission_percent
                if (not is_theater_scoped(current_admin) and payload.platform_commission_percent is not None)
                else 0.0
            ),
            kyc_status="Pending",
            settlement_enabled=True if payload.settlement_enabled is None else payload.settlement_enabled,
        )
        db.add(row)

    record_activity(
        db,
        actor=current_admin,
        action="theater.payout_account_updated",
        entity_type="theater_payout_account",
        entity_id=scoped_tid,
        summary=f"Updated linked bank payout account ({row.account_number_masked}, {row.ifsc_code}) for '{th.name}'",
        details={
            "bank_name": row.bank_name,
            "account_number_masked": row.account_number_masked,
            "razorpay_linked_account_id": row.razorpay_linked_account_id,
        },
        theater_id=scoped_tid,
    )
    db.commit()
    db.refresh(row)
    return _serialize_payout(row)


@admin_router.patch("/payout-account/{theater_id}/kyc")
def update_payout_kyc_status(
    theater_id: str,
    payload: PayoutKycUpdateRequest,
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    row = db.query(TheaterPayoutAccount).filter(TheaterPayoutAccount.theater_id == theater_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Payout account not configured for this theater.")
    old = row.kyc_status
    row.kyc_status = payload.kyc_status
    record_activity(
        db,
        actor=current_admin,
        action="theater.payout_kyc_updated",
        entity_type="theater_payout_account",
        entity_id=theater_id,
        summary=f"Updated payout KYC status from {old} to {row.kyc_status}",
        theater_id=theater_id,
    )
    db.commit()
    return _serialize_payout(row)


@admin_router.get("/settlements")
def list_settlements(
    theater_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    current_user: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    """List Razorpay Route split-settlement records per booking/payment (tenant-isolated)."""
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    q = (
        db.query(Payment, Booking)
        .join(Booking, Booking.id == Payment.booking_id)
        .filter(Payment.status.in_([PaymentStatus.success, PaymentStatus.refunded]))
        .order_by(Payment.created_at.desc())
    )
    if scoped_tid:
        q = q.filter(Booking.theater_id == scoped_tid)
    rows = q.limit(limit).all()
    return [
        {
            "payment_id": p.id,
            "booking_id": b.id,
            "booking_reference": b.reference,
            "theater_id": b.theater_id,
            "booking_source": b.booking_source,
            "gross_amount": round(float(p.amount or 0.0), 2),
            "theater_share_amount": round(float(p.theater_share_amount or 0.0), 2),
            "platform_fee_amount": round(float(p.platform_fee_amount or 0.0), 2),
            "transfer_id": p.transfer_id,
            "linked_account_id": p.linked_account_id,
            "payment_status": p.status.value if hasattr(p.status, "value") else str(p.status),
            "settlement_status": p.settlement_status,
            "is_simulated": bool(p.is_simulated),
            "created_at": p.created_at.isoformat() if p.created_at else None,
        }
        for p, b in rows
    ]
