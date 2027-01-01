"""Admin analytics routes — operational, RevPAS, ticket routing, SLA compliance, and CSV export."""

from __future__ import annotations

import csv
from datetime import datetime, timedelta, timezone
import io
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.dependencies import get_scoped_theater_id, is_theater_scoped, require_admin, require_staff, require_super_admin, require_theater_operator
from app.db.session import get_db
from app.models.activity_log import ActivityLog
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
from app.models.support_ticket import (
    FeedbackLog,
    SupportTicket,
    TicketCategory,
    TicketPriority,
    TicketStatus,
)
from app.models.theater import Screen, Show, ShowSeat, ShowSeatStatus
from app.models.user import User
from app.schemas import ActivityLogResponse, AdminAnalyticsResponse
from app.utils.pagination import paginate_query

router = APIRouter(tags=["Admin Analytics"])


def _csv_safe(value):
    s = "" if value is None else str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def _parse_date_range(
    days: int,
    start_date: Optional[str],
    end_date: Optional[str],
) -> tuple[datetime, datetime, str]:
    now = datetime.now(timezone.utc)
    if end_date:
        try:
            dt_end = datetime.fromisoformat(end_date)
            if dt_end.tzinfo is None:
                dt_end = dt_end.replace(tzinfo=timezone.utc)
            end_label = end_date[:10]
            if len(end_date) == 10:
                dt_end = dt_end + timedelta(days=1) - timedelta(microseconds=1)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid end_date format '{end_date}'.") from exc
    else:
        dt_end = now
        end_label = dt_end.date().isoformat()

    if start_date:
        try:
            dt_start = datetime.fromisoformat(start_date)
            if dt_start.tzinfo is None:
                dt_start = dt_start.replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid start_date format '{start_date}'.") from exc
    else:
        dt_start = dt_end - timedelta(days=max(1, days) - 1)
        dt_start = dt_start.replace(hour=0, minute=0, second=0, microsecond=0)

    if dt_start > dt_end:
        raise HTTPException(status_code=422, detail="start_date must be <= end_date.")
    return dt_start, dt_end, end_label


def _compute_analytics(
    days: int,
    db: Session,
    *,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    theater_id: Optional[str] = None,
) -> AdminAnalyticsResponse:
    start, end, _end_label = _parse_date_range(days, start_date, end_date)
    span_days = max(1, min(90, (end.date() - start.date()).days + 1))

    def _bk_filter(q):
        return q.filter(Booking.theater_id == theater_id) if theater_id else q

    def _tk_filter(q):
        return q.filter(SupportTicket.theater_id == theater_id) if theater_id else q

    def _ss_filter(q):
        if not theater_id:
            return q
        return (
            q.join(Show, Show.id == ShowSeat.show_id)
            .join(Screen, Screen.id == Show.screen_id)
            .filter(Screen.theater_id == theater_id)
        )

    confirmed_in_range_q = _bk_filter(
        db.query(Booking).filter(
            Booking.status == BookingStatus.confirmed,
            Booking.created_at >= start,
            Booking.created_at <= end,
        )
    )
    total_bookings = confirmed_in_range_q.count()

    tickets_sold = (
        _bk_filter(
            db.query(func.count(BookingItem.id))
            .join(Booking, Booking.id == BookingItem.booking_id)
            .filter(
                Booking.status == BookingStatus.confirmed,
                Booking.created_at >= start,
                Booking.created_at <= end,
            )
        ).scalar()
        or 0
    )

    gross_booking_value = (
        _bk_filter(
            db.query(func.sum(Booking.total_amount))
            .filter(
                Booking.status == BookingStatus.confirmed,
                Booking.created_at >= start,
                Booking.created_at <= end,
            )
        ).scalar()
        or 0.0
    )

    collected_payments = (
        _bk_filter(
            db.query(func.sum(Payment.amount))
            .join(Booking, Booking.id == Payment.booking_id)
            .filter(
                Payment.status == PaymentStatus.success,
                Booking.created_at >= start,
                Booking.created_at <= end,
            )
        ).scalar()
        or 0.0
    )

    refunds_total = (
        _bk_filter(
            db.query(func.sum(RefundRequest.amount))
            .join(Booking, Booking.id == RefundRequest.booking_id)
            .filter(
                RefundRequest.status == RefundStatus.approved,
                RefundRequest.created_at >= start,
                RefundRequest.created_at <= end,
            )
        ).scalar()
        or 0.0
    )

    net_revenue = max(0.0, float(collected_payments) - float(refunds_total))

    # Online vs counter stats
    online_bk = confirmed_in_range_q.filter(Booking.booking_source == "online").all()
    counter_bk = confirmed_in_range_q.filter(Booking.booking_source == "counter").all()
    online_vs_counter = {
        "online_bookings": len(online_bk),
        "online_revenue": round(sum(float(b.total_amount or 0) for b in online_bk), 2),
        "counter_bookings": len(counter_bk),
        "counter_revenue": round(sum(float(b.total_amount or 0) for b in counter_bk), 2),
    }

    # Today's snapshot (UTC day matching DB timestamps)
    now_utc = datetime.now(timezone.utc)
    today_start = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = today_start + timedelta(days=1)

    today_shows_q = db.query(func.count(Show.id)).filter(
        Show.is_active == True,
        Show.show_datetime >= today_start,
        Show.show_datetime < today_end,
    )
    if theater_id:
        today_shows_q = today_shows_q.join(Screen, Screen.id == Show.screen_id).filter(Screen.theater_id == theater_id)
    today_shows = int(today_shows_q.scalar() or 0)

    today_bookings = int(
        _bk_filter(
            db.query(func.count(Booking.id)).filter(
                Booking.status == BookingStatus.confirmed,
                Booking.created_at >= today_start,
                Booking.created_at < today_end,
            )
        ).scalar()
        or 0
    )
    today_tickets_sold = int(
        _bk_filter(
            db.query(func.count(BookingItem.id))
            .join(Booking, Booking.id == BookingItem.booking_id)
            .filter(
                Booking.status == BookingStatus.confirmed,
                Booking.created_at >= today_start,
                Booking.created_at < today_end,
            )
        ).scalar()
        or 0
    )
    today_collection = float(
        _bk_filter(
            db.query(func.sum(Payment.amount))
            .join(Booking, Booking.id == Payment.booking_id)
            .filter(
                Payment.status == PaymentStatus.success,
                Booking.created_at >= today_start,
                Booking.created_at < today_end,
            )
        ).scalar()
        or 0.0
    )

    total_seats = _ss_filter(db.query(func.count(ShowSeat.id))).scalar() or 0
    booked_seats = (
        _ss_filter(db.query(func.count(ShowSeat.id)).filter(ShowSeat.status == ShowSeatStatus.booked)).scalar()
        or 0
    )
    average_occupancy = round((booked_seats / total_seats) * 100, 1) if total_seats > 0 else 0.0
    revpas = round(float(net_revenue) / total_seats, 2) if total_seats > 0 else 0.0

    # Screen-wise occupancy
    sc_q = db.query(Screen)
    if theater_id:
        sc_q = sc_q.filter(Screen.theater_id == theater_id)
    screen_occupancy = []
    for sc in sc_q.order_by(Screen.screen_number.asc()).limit(25).all():
        s_tot = (
            db.query(func.count(ShowSeat.id))
            .join(Show, Show.id == ShowSeat.show_id)
            .filter(Show.screen_id == sc.id)
            .scalar()
            or 0
        )
        s_bk = (
            db.query(func.count(ShowSeat.id))
            .join(Show, Show.id == ShowSeat.show_id)
            .filter(Show.screen_id == sc.id, ShowSeat.status == ShowSeatStatus.booked)
            .scalar()
            or 0
        )
        screen_occupancy.append({
            "screen_id": sc.id,
            "screen_label": f"Screen {sc.screen_number} ({sc.screen_format or '2D'})",
            "total_seats": int(s_tot),
            "booked_seats": int(s_bk),
            "occupancy_pct": round((s_bk / s_tot) * 100, 1) if s_tot > 0 else 0.0,
        })

    recent_bk_rows = (
        _bk_filter(db.query(Booking))
        .order_by(Booking.created_at.desc())
        .limit(8)
        .all()
    )
    recent_bookings = [
        {
            "id": b.id,
            "reference": b.reference,
            "booking_source": getattr(b, "booking_source", "online") or "online",
            "status": b.status.value,
            "total_amount": round(float(b.total_amount or 0), 2),
            "contact_email": b.contact_email,
            "created_at": b.created_at.isoformat() if b.created_at else None,
        }
        for b in recent_bk_rows
    ]

    tickets_in_range = (
        _tk_filter(
            db.query(SupportTicket)
            .filter(SupportTicket.created_at >= start, SupportTicket.created_at <= end)
        ).all()
    )

    open_tickets = (
        _tk_filter(
            db.query(func.count(SupportTicket.id))
            .filter(
                SupportTicket.status.in_([
                    TicketStatus.auto_routed,
                    TicketStatus.manual_triage,
                    TicketStatus.escalated,
                    TicketStatus.in_progress,
                ])
            )
        ).scalar()
        or 0
    )
    high_priority = (
        _tk_filter(
            db.query(func.count(SupportTicket.id))
            .filter(
                SupportTicket.priority.in_([TicketPriority.p2_high, TicketPriority.p1_critical]),
                SupportTicket.status != TicketStatus.closed,
            )
        ).scalar()
        or 0
    )
    escalated_tickets = sum(
        1 for t in tickets_in_range if t.status == TicketStatus.escalated or t.safety_critical
    )

    # Auto_Routed vs Manual_Triage vs Escalated routing share
    auto_routed_cnt = sum(1 for t in tickets_in_range if t.status == TicketStatus.auto_routed)
    manual_triage_cnt = sum(
        1 for t in tickets_in_range if t.status == TicketStatus.manual_triage or t.needs_staff_confirmation
    )
    triaged_denom = max(1, len(tickets_in_range))
    routing_share = {
        "auto_routed_count": auto_routed_cnt,
        "manual_triage_count": manual_triage_cnt,
        "escalated_count": escalated_tickets,
        "auto_routed_pct": round((auto_routed_cnt / triaged_denom) * 100, 1) if tickets_in_range else 0.0,
        "manual_triage_pct": round((manual_triage_cnt / triaged_denom) * 100, 1) if tickets_in_range else 0.0,
        "escalated_pct": round((escalated_tickets / triaged_denom) * 100, 1) if tickets_in_range else 0.0,
    }

    # SLA compliance
    now = datetime.now(timezone.utc)
    sla_tracked = [t for t in tickets_in_range if t.sla_due_at is not None]
    breached_cnt = 0
    for t in sla_tracked:
        due = t.sla_due_at if t.sla_due_at.tzinfo else t.sla_due_at.replace(tzinfo=timezone.utc)
        if t.sla_breached:
            breached_cnt += 1
        elif t.resolved_at is not None:
            res = t.resolved_at if t.resolved_at.tzinfo else t.resolved_at.replace(tzinfo=timezone.utc)
            if res > due:
                breached_cnt += 1
        elif t.status not in (TicketStatus.resolved, TicketStatus.closed) and now > due:
            breached_cnt += 1
    met_cnt = len(sla_tracked) - breached_cnt
    sla_compliance = {
        "total_tracked": len(sla_tracked),
        "met_count": met_cnt,
        "breached_count": breached_cnt,
        "compliance_rate_pct": round((met_cnt / len(sla_tracked)) * 100, 1) if sla_tracked else 100.0,
    }

    # AI triage accuracy, staff correction rate, and accuracy trend
    reviewed_tickets = (
        _tk_filter(
            db.query(SupportTicket)
            .filter(SupportTicket.confirmed_category.isnot(None))
        ).all()
    )
    reviewed_ids = {t.id for t in reviewed_tickets}
    matching_count = sum(1 for t in reviewed_tickets if t.confirmed_category == t.category)
    corrected_count = sum(1 for t in reviewed_tickets if t.confirmed_category != t.category)

    fb_q = db.query(FeedbackLog)
    if theater_id:
        fb_q = fb_q.join(SupportTicket, SupportTicket.id == FeedbackLog.ticket_id).filter(
            SupportTicket.theater_id == theater_id
        )
    feedback_rows = fb_q.all()
    extra_feedback = [fb for fb in feedback_rows if fb.ticket_id not in reviewed_ids]
    reviewed_count = len(reviewed_tickets) + len(extra_feedback)
    matching_count += sum(
        1 for fb in extra_feedback if fb.predicted_category == fb.corrected_category
    )
    corrected_count += sum(
        1 for fb in extra_feedback if fb.predicted_category != fb.corrected_category
    )

    if reviewed_count >= 5:
        ai_accuracy: float | str = round((matching_count / reviewed_count) * 100, 1)
        insufficient = False
        triage_status = "computed"
    else:
        ai_accuracy = "insufficient data"
        insufficient = True
        triage_status = "insufficient_data"

    staff_correction_rate = (
        round((corrected_count / reviewed_count) * 100, 1) if reviewed_count > 0 else 0.0
    )

    trend_buckets: dict[str, dict[str, int]] = {}
    for t in reviewed_tickets:
        dt = t.updated_at or t.created_at or now
        key = dt.strftime("%Y-%m-%d")
        bucket = trend_buckets.setdefault(key, {"reviewed": 0, "matched": 0})
        bucket["reviewed"] += 1
        if t.confirmed_category == t.category:
            bucket["matched"] += 1
    for fb in extra_feedback:
        dt = fb.created_at or now
        key = dt.strftime("%Y-%m-%d")
        bucket = trend_buckets.setdefault(key, {"reviewed": 0, "matched": 0})
        bucket["reviewed"] += 1
        if fb.predicted_category == fb.corrected_category:
            bucket["matched"] += 1
    accuracy_trend = [
        {
            "date": day_key,
            "reviewed": vals["reviewed"],
            "matched": vals["matched"],
            "accuracy_pct": round((vals["matched"] / vals["reviewed"]) * 100, 1) if vals["reviewed"] else 0.0,
        }
        for day_key, vals in sorted(trend_buckets.items())
    ]

    # Daily booking trend (inclusive of end day)
    booking_trend = []
    trend_start = end - timedelta(days=span_days - 1)
    for i in range(span_days):
        day = trend_start + timedelta(days=i)
        day_start = day.replace(hour=0, minute=0, second=0, microsecond=0)
        day_end = day_start + timedelta(days=1)

        day_bookings = (
            _bk_filter(
                db.query(func.count(Booking.id))
                .filter(
                    Booking.status == BookingStatus.confirmed,
                    Booking.created_at >= day_start,
                    Booking.created_at < day_end,
                )
            ).scalar()
            or 0
        )
        day_revenue = (
            _bk_filter(
                db.query(func.sum(Booking.ticket_amount - Booking.discount_amount))
                .join(Payment, Payment.booking_id == Booking.id)
                .filter(
                    Booking.status == BookingStatus.confirmed,
                    Payment.status == PaymentStatus.success,
                    Booking.created_at >= day_start,
                    Booking.created_at < day_end,
                )
            ).scalar()
            or 0.0
        )
        booking_trend.append({
            "date": day_start.strftime("%d %b"),
            "bookings": day_bookings,
            "revenue": round(float(day_revenue), 2),
        })

    # Canonical 6-category ticket volume
    cat_counts: dict[str, int] = {cat.value: 0 for cat in TicketCategory}
    for t in tickets_in_range:
        effective = t.confirmed_category or t.category
        if effective is not None:
            cat_counts[effective.value] = cat_counts.get(effective.value, 0) + 1

    total_t_cnt = len(tickets_in_range)
    category_distribution = [
        {
            "category": cat_name,
            "count": count,
            "percent": round((count / total_t_cnt) * 100, 1) if total_t_cnt > 0 else 0.0,
        }
        for cat_name, count in cat_counts.items()
    ]

    # Per-movie distinct booking & revenue stats
    movie_q = (
        db.query(
            Movie,
            func.count(func.distinct(Booking.id)),
            func.sum(BookingItem.price),
        )
        .join(Show, Show.movie_id == Movie.id)
        .join(Screen, Screen.id == Show.screen_id)
        .join(BookingItem, BookingItem.show_id == Show.id)
        .join(Booking, Booking.id == BookingItem.booking_id)
        .join(Payment, Payment.booking_id == Booking.id)
        .filter(
            Booking.status == BookingStatus.confirmed,
            Payment.status == PaymentStatus.success,
            Booking.created_at >= start,
            Booking.created_at <= end,
        )
    )
    if theater_id:
        movie_q = movie_q.filter(Screen.theater_id == theater_id)
    movie_rows = movie_q.group_by(Movie.id).all()
    movie_stats = []
    for movie, booking_count, revenue in movie_rows:
        m_total_q = (
            db.query(func.count(ShowSeat.id))
            .join(Show, Show.id == ShowSeat.show_id)
            .join(Screen, Screen.id == Show.screen_id)
            .filter(Show.movie_id == movie.id)
        )
        m_booked_q = (
            db.query(func.count(ShowSeat.id))
            .join(Show, Show.id == ShowSeat.show_id)
            .join(Screen, Screen.id == Show.screen_id)
            .filter(Show.movie_id == movie.id, ShowSeat.status == ShowSeatStatus.booked)
        )
        if theater_id:
            m_total_q = m_total_q.filter(Screen.theater_id == theater_id)
            m_booked_q = m_booked_q.filter(Screen.theater_id == theater_id)
        m_total = m_total_q.scalar() or 0
        m_booked = m_booked_q.scalar() or 0
        m_rev = float(revenue or 0.0)
        movie_stats.append({
            "movie_id": movie.id,
            "title": movie.title,
            "format": movie.format,
            "bookings": int(booking_count or 0),
            "net_revenue": round(m_rev, 2),
            "occupancy": round((m_booked / m_total) * 100, 1) if m_total > 0 else 0.0,
            "revpas": round(m_rev / m_total, 2) if m_total > 0 else 0.0,
            "status": "Now showing",
        })

    sent_counts: dict[str, int] = {}
    for t in tickets_in_range:
        if t.sentiment is not None:
            sent_counts[t.sentiment.value] = sent_counts.get(t.sentiment.value, 0) + 1

    return AdminAnalyticsResponse(
        total_bookings=total_bookings,
        tickets_sold=int(tickets_sold),
        gross_booking_value=round(float(gross_booking_value), 2),
        collected_payments=round(float(collected_payments), 2),
        refunds_total=round(float(refunds_total), 2),
        net_revenue=round(float(net_revenue), 2),
        average_occupancy=average_occupancy,
        revpas=revpas,
        today_shows=today_shows,
        today_bookings=today_bookings,
        today_tickets_sold=today_tickets_sold,
        today_collection=round(today_collection, 2),
        online_vs_counter=online_vs_counter,
        screen_occupancy=screen_occupancy,
        recent_bookings=recent_bookings,
        open_support_tickets=open_tickets,
        high_priority_tickets=high_priority,
        escalated_tickets=escalated_tickets,
        total_tickets=total_t_cnt,
        ai_triage_accuracy=ai_accuracy,
        ai_triage_insufficient_data=insufficient,
        ai_triage_status=triage_status,
        ai_triage_reviewed_count=reviewed_count,
        staff_correction_rate=staff_correction_rate,
        sla_compliance=sla_compliance,
        routing_share=routing_share,
        accuracy_trend=accuracy_trend,
        ticket_volume_by_category=category_distribution,
        booking_trend=booking_trend,
        category_distribution=category_distribution,
        movie_stats=movie_stats,
        sentiment_distribution=sent_counts,
        date_range={"start_date": start.date().isoformat(), "end_date": _end_label},
    )


@router.get("/admin/analytics", response_model=AdminAnalyticsResponse)
def get_analytics(
    days: int = Query(7, ge=1, le=365),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    theater_id: Optional[str] = Query(None),
    current_user=Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Return platform or theater-scoped analytics computed from real database records."""
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    return _compute_analytics(days, db, start_date=start_date, end_date=end_date, theater_id=scoped_tid)


@router.get("/analytics/dashboard", response_model=AdminAnalyticsResponse)
def get_analytics_dashboard_alias(
    days: int = Query(7, ge=1, le=365),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    theater_id: Optional[str] = Query(None),
    current_user=Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Frontend compatibility alias for /api/admin/analytics."""
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    return _compute_analytics(days, db, start_date=start_date, end_date=end_date, theater_id=scoped_tid)


@router.get("/admin/analytics/export")
def export_analytics_csv(
    days: int = Query(7, ge=1, le=365),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    theater_id: Optional[str] = Query(None),
    current_user=Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Export platform or theater operational, RevPAS, ticket routing, and SLA metrics as CSV."""
    scoped_tid = get_scoped_theater_id(current_user, theater_id)
    data = _compute_analytics(days, db, start_date=start_date, end_date=end_date, theater_id=scoped_tid)
    buf = io.StringIO()
    writer = csv.writer(buf)

    writer.writerow(["section", "metric", "value", "extra"])
    writer.writerow(["summary", "start_date", data.date_range.get("start_date", ""), ""])
    writer.writerow(["summary", "end_date", data.date_range.get("end_date", ""), ""])
    writer.writerow(["summary", "total_bookings", data.total_bookings, ""])
    writer.writerow(["summary", "net_revenue", data.net_revenue, "INR"])
    writer.writerow(["summary", "average_occupancy_pct", data.average_occupancy, "%"])
    writer.writerow(["summary", "revpas", data.revpas, "INR"])
    writer.writerow(["summary", "total_tickets", data.total_tickets, ""])
    writer.writerow(["summary", "open_support_tickets", data.open_support_tickets, ""])
    writer.writerow(["summary", "escalated_tickets", data.escalated_tickets, ""])
    writer.writerow(["summary", "ai_triage_accuracy", data.ai_triage_accuracy, data.ai_triage_status])
    writer.writerow(["summary", "staff_correction_rate_pct", data.staff_correction_rate, "%"])
    writer.writerow(["summary", "sla_compliance_pct", data.sla_compliance.get("compliance_rate_pct", 100.0), ""])
    writer.writerow(["routing", "auto_routed_count", data.routing_share.get("auto_routed_count", 0), ""])
    writer.writerow(["routing", "manual_triage_count", data.routing_share.get("manual_triage_count", 0), ""])
    writer.writerow(["routing", "escalated_count", data.routing_share.get("escalated_count", 0), ""])

    for cat in data.ticket_volume_by_category:
        writer.writerow(["ticket_category", cat["category"], cat["count"], f"{cat['percent']}%"])

    for mv in data.movie_stats:
        writer.writerow(["movie", _csv_safe(mv["title"]), mv["bookings"], _csv_safe(f"rev={mv['net_revenue']};occ={mv['occupancy']}%;revpas={mv['revpas']}")])

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="smarttheater_analytics.csv"'},
    )


@router.get("/admin/activity-logs", response_model=list[ActivityLogResponse])
def list_activity_logs(
    response: Response,
    entity_type: Optional[str] = Query(None),
    action: Optional[str] = Query(None),
    actor_role: Optional[str] = Query(None),
    theater_id: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=100),
    current_admin: User = Depends(require_theater_operator),
    db: Session = Depends(get_db),
):
    """Super Admin (platform-wide) or Theater Admin/Manager (own theater audit trail)."""
    scoped_tid = get_scoped_theater_id(current_admin, theater_id)
    q = db.query(ActivityLog).order_by(ActivityLog.created_at.desc())
    if scoped_tid:
        q = q.filter(ActivityLog.theater_id == scoped_tid)
    if entity_type:
        q = q.filter(ActivityLog.entity_type == entity_type)
    if action:
        q = q.filter(ActivityLog.action.ilike(f"%{action.strip()}%"))
    if actor_role:
        q = q.filter(ActivityLog.actor_role == actor_role)
    if search and search.strip():
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                ActivityLog.summary.ilike(term),
                ActivityLog.actor_name.ilike(term),
                ActivityLog.actor_email.ilike(term),
                ActivityLog.action.ilike(term),
                ActivityLog.entity_id.ilike(term),
            )
        )
    return paginate_query(q, page=page, page_size=page_size, response=response)
