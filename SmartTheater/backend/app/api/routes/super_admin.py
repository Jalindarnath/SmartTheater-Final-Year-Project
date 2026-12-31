"""
Super Admin Platform Governance API routes.
Strictly gated by `require_super_admin` — Theater Admins, Managers, Staff, and Customers
always receive HTTP 403.

Preserves and complements existing admin modules (Dashboard Analytics, Staff, Customers,
Movies, Bookings, Payments, Refunds, Support Tickets, Activity Logs, Ops Status).
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies import require_super_admin
from app.core.config import settings
from app.db.session import get_db
from app.models.activity_log import ActivityLog
from app.models.booking import (
    Booking,
    BookingStatus,
    Payment,
    PaymentStatus,
    RefundRequest,
    RefundStatus,
)
from app.models.movie import Movie
from app.models.support_ticket import SupportTicket, TicketStatus
from app.models.theater import Screen, Show, Theater
from app.models.user import User, UserRole
from app.services import seat_lock_service
from app.services.activity_service import record_activity
from app.services.notification_service import notify_theater_admins, notify_user

router = APIRouter(prefix="/admin/platform", tags=["Super Admin Platform"])


class BroadcastNotificationRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=180)
    message: str = Field(..., min_length=5, max_length=2000)
    category: str = Field("system", pattern=r"^(system|promo|show|booking|refund)$")
    theater_id: Optional[str] = None  # NULL = all active theaters


@router.get("/overview")
def get_platform_overview(
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    """Platform-wide Super Admin executive summary (theaters, customers, revenue, health, recent activity)."""
    total_theaters = int(db.query(func.count(Theater.id)).scalar() or 0)
    active_theaters = int(
        db.query(func.count(Theater.id)).filter(Theater.status == "Active", Theater.is_active == True).scalar() or 0
    )
    pending_theaters = int(
        db.query(func.count(Theater.id)).filter(Theater.status == "Pending").scalar() or 0
    )
    suspended_theaters = int(
        db.query(func.count(Theater.id)).filter((Theater.status == "Suspended") | (Theater.is_active == False)).scalar() or 0
    )
    total_customers = int(
        db.query(func.count(User.id)).filter(User.role == UserRole.customer).scalar() or 0
    )
    total_theater_admins = int(
        db.query(func.count(User.id)).filter(User.role == UserRole.theater_admin).scalar() or 0
    )
    total_bookings = int(db.query(func.count(Booking.id)).scalar() or 0)
    confirmed_bookings = int(
        db.query(func.count(Booking.id)).filter(Booking.status == BookingStatus.confirmed).scalar() or 0
    )
    cancelled_bookings = int(
        db.query(func.count(Booking.id)).filter(Booking.status == BookingStatus.cancelled).scalar() or 0
    )
    gross_revenue = float(
        db.query(func.sum(Booking.total_amount))
        .filter(Booking.status == BookingStatus.confirmed)
        .scalar()
        or 0.0
    )
    refunds_approved = float(
        db.query(func.sum(RefundRequest.amount))
        .filter(RefundRequest.status == RefundStatus.approved)
        .scalar()
        or 0.0
    )
    pending_refunds = int(
        db.query(func.count(RefundRequest.id)).filter(RefundRequest.status == RefundStatus.pending).scalar() or 0
    )
    failed_payments = int(
        db.query(func.count(Payment.id)).filter(Payment.status == PaymentStatus.failed).scalar() or 0
    )
    open_tickets = int(
        db.query(func.count(SupportTicket.id))
        .filter(SupportTicket.status.notin_([TicketStatus.resolved, TicketStatus.closed]))
        .scalar()
        or 0
    )
    escalated_tickets = int(
        db.query(func.count(SupportTicket.id))
        .filter(SupportTicket.status == TicketStatus.escalated)
        .scalar()
        or 0
    )

    # Top theaters by bookings/revenue
    rev_rows = (
        db.query(
            Booking.theater_id,
            func.count(Booking.id),
            func.sum(Booking.total_amount),
        )
        .filter(Booking.status == BookingStatus.confirmed, Booking.theater_id.isnot(None))
        .group_by(Booking.theater_id)
        .all()
    )
    rev_map = {tid: (int(cnt), round(float(tot or 0.0), 2)) for tid, cnt, tot in rev_rows}
    theater_map = {t.id: t for t in db.query(Theater).all()}
    top_theaters = []
    for tid, (cnt, tot) in sorted(rev_map.items(), key=lambda kv: kv[1][1], reverse=True)[:10]:
        th = theater_map.get(tid)
        if th:
            top_theaters.append({
                "theater_id": tid,
                "name": th.name,
                "city": th.city,
                "status": th.status,
                "bookings": cnt,
                "revenue": tot,
            })

    recent_logs = (
        db.query(ActivityLog)
        .order_by(ActivityLog.created_at.desc())
        .limit(12)
        .all()
    )

    redis_ok = seat_lock_service.is_redis_healthy()
    return {
        "theaters": {
            "total": total_theaters,
            "active": active_theaters,
            "pending": pending_theaters,
            "suspended": suspended_theaters,
        },
        "users": {
            "total_customers": total_customers,
            "total_theater_admins": total_theater_admins,
        },
        "bookings": {
            "total": total_bookings,
            "confirmed": confirmed_bookings,
            "cancelled": cancelled_bookings,
        },
        "revenue": {
            "gross": round(gross_revenue, 2),
            "refunds_approved": round(refunds_approved, 2),
            "net": round(max(0.0, gross_revenue - refunds_approved), 2),
            "pending_refunds": pending_refunds,
            "failed_payments": failed_payments,
        },
        "support": {
            "open_tickets": open_tickets,
            "escalated_tickets": escalated_tickets,
        },
        "system": {
            "redis_connected": redis_ok,
            "payment_mode": "mock_sandbox" if settings.MOCK_PAYMENTS else "razorpay_live",
            "environment": settings.ENV,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        },
        "top_theaters": top_theaters,
        "recent_activities": [
            {
                "id": log.id,
                "actor_name": log.actor_name,
                "actor_role": log.actor_role,
                "action": log.action,
                "summary": log.summary,
                "theater_id": log.theater_id,
                "created_at": log.created_at.isoformat() if log.created_at else None,
            }
            for log in recent_logs
        ],
    }


@router.get("/theaters")
def list_platform_theaters(
    status_filter: Optional[str] = Query(None, alias="status"),
    search: Optional[str] = Query(None),
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    """Enriched platform-wide theater registry with screens, shows, bookings, revenue & admin emails."""
    q = db.query(Theater)
    if status_filter:
        q = q.filter(Theater.status == status_filter)
    if search and search.strip():
        term = f"%{search.strip()}%"
        q = q.filter(
            Theater.name.ilike(term) | Theater.city.ilike(term) | Theater.location.ilike(term)
        )
    theaters = q.order_by(Theater.status.desc(), Theater.name.asc()).all()

    screens_by_th = dict(
        db.query(Screen.theater_id, func.count(Screen.id)).group_by(Screen.theater_id).all()
    )
    shows_by_th = dict(
        db.query(Screen.theater_id, func.count(Show.id))
        .join(Show, Show.screen_id == Screen.id)
        .filter(Show.is_active == True)
        .group_by(Screen.theater_id)
        .all()
    )
    bk_rows = (
        db.query(Booking.theater_id, func.count(Booking.id), func.sum(Booking.total_amount))
        .filter(Booking.status == BookingStatus.confirmed, Booking.theater_id.isnot(None))
        .group_by(Booking.theater_id)
        .all()
    )
    bk_map = {tid: (int(cnt), round(float(rev or 0.0), 2)) for tid, cnt, rev in bk_rows}

    admins_by_th: dict[str, list[str]] = {}
    for email, tid in (
        db.query(User.email, User.theater_id)
        .filter(User.role == UserRole.theater_admin, User.theater_id.isnot(None))
        .all()
    ):
        admins_by_th.setdefault(tid, []).append(email)

    result = []
    for t in theaters:
        bk_cnt, rev = bk_map.get(t.id, (0, 0.0))
        result.append({
            "id": t.id,
            "name": t.name,
            "slug": t.slug,
            "city": t.city,
            "location": t.location,
            "status": t.status,
            "is_active": bool(t.is_active),
            "brand_color": t.brand_color,
            "contact_email": t.contact_email,
            "contact_phone": t.contact_phone,
            "screens_count": int(screens_by_th.get(t.id, 0)),
            "active_shows_count": int(shows_by_th.get(t.id, 0)),
            "confirmed_bookings": bk_cnt,
            "gross_revenue": rev,
            "admin_emails": admins_by_th.get(t.id, []),
        })
    return result


@router.post("/broadcast")
def broadcast_platform_notification(
    payload: BroadcastNotificationRequest,
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    """Send a platform-wide announcement/notification to all active Theater Admins (or one theater)."""
    recipients = 0
    if payload.theater_id:
        th = db.query(Theater).filter(Theater.id == payload.theater_id).first()
        if not th:
            raise HTTPException(status_code=404, detail="Target theater not found.")
        recipients = notify_theater_admins(
            db,
            theater_id=th.id,
            category=payload.category,
            title=payload.title.strip(),
            message=payload.message.strip(),
            link="/theater-profile",
        )
    else:
        target_users = (
            db.query(User.id, User.theater_id)
            .filter(
                User.is_active == True,
                User.role.in_([UserRole.theater_admin, UserRole.theater_manager]),
            )
            .all()
        )
        for uid, tid in target_users:
            notify_user(
                db,
                user_id=uid,
                theater_id=tid,
                category=payload.category,
                title=payload.title.strip(),
                message=payload.message.strip(),
                link="/theater-profile",
            )
            recipients += 1

    record_activity(
        db,
        actor=current_admin,
        action="platform.broadcast_sent",
        entity_type="notification",
        entity_id=payload.theater_id or "all_theaters",
        summary=f"Sent platform notification '{payload.title.strip()}' to {recipients} theater admin(s)",
        details={"category": payload.category, "recipients": recipients},
    )
    db.commit()
    return {"recipients_notified": recipients, "title": payload.title.strip(), "theater_id": payload.theater_id}


@router.get("/movies-audit")
def audit_platform_movies(
    current_admin: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    """Identify duplicate movie titles and incomplete metadata across the SmartTheater catalog."""
    movies = db.query(Movie).order_by(Movie.title.asc()).all()
    title_buckets: dict[str, list[dict]] = {}
    incomplete: list[dict] = []

    for m in movies:
        norm = " ".join((m.title or "").lower().split())
        title_buckets.setdefault(norm, []).append({"id": m.id, "title": m.title, "language": m.language, "is_active": bool(m.is_active)})

        missing = []
        if not m.poster_url:
            missing.append("poster_url")
        if not m.description:
            missing.append("description")
        if not m.genre:
            missing.append("genre")
        if not m.certification:
            missing.append("certification")
        if missing:
            incomplete.append({
                "id": m.id,
                "title": m.title,
                "missing_fields": missing,
                "is_active": bool(m.is_active),
            })

    duplicates = [
        {"normalized_title": k, "count": len(v), "records": v}
        for k, v in title_buckets.items()
        if len(v) > 1
    ]
    return {
        "total_movies": len(movies),
        "duplicate_groups": duplicates,
        "incomplete_movies": incomplete,
    }
