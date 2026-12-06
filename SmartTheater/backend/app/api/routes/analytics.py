"""Admin analytics routes — calculates metrics from real database records."""

from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.db.session import get_db
from app.models.booking import Booking, BookingItem, BookingStatus, Payment, PaymentStatus
from app.models.movie import Movie
from app.models.theater import Show, ShowSeat, ShowSeatStatus
from app.models.support_ticket import (
    SupportTicket,
    FeedbackLog,
    TicketStatus,
    TicketPriority,
)
from app.schemas import AdminAnalyticsResponse
from app.api.dependencies import require_staff

router = APIRouter(tags=["Admin Analytics"])


def _compute_analytics(days: int, db: Session) -> AdminAnalyticsResponse:
    now = datetime.now(timezone.utc)
    start = now - timedelta(days=days)

    total_bookings = (
        db.query(func.count(Booking.id))
        .filter(Booking.status == BookingStatus.confirmed)
        .scalar() or 0
    )

    net_revenue = (
        db.query(func.sum(Booking.ticket_amount))
        .join(Payment, Payment.booking_id == Booking.id)
        .filter(
            Booking.status == BookingStatus.confirmed,
            Payment.status == PaymentStatus.success,
        )
        .scalar() or 0.0
    )

    total_seats = db.query(func.count(ShowSeat.id)).scalar() or 0
    booked_seats = (
        db.query(func.count(ShowSeat.id))
        .filter(ShowSeat.status == ShowSeatStatus.booked)
        .scalar() or 0
    )
    average_occupancy = round((booked_seats / total_seats) * 100, 1) if total_seats > 0 else 0.0

    open_tickets = (
        db.query(func.count(SupportTicket.id))
        .filter(
            SupportTicket.status.in_([
                TicketStatus.auto_routed,
                TicketStatus.manual_triage,
                TicketStatus.escalated,
                TicketStatus.in_progress,
            ])
        )
        .scalar() or 0
    )
    high_priority = (
        db.query(func.count(SupportTicket.id))
        .filter(
            SupportTicket.priority.in_([TicketPriority.p2_high, TicketPriority.p1_critical]),
            SupportTicket.status != TicketStatus.closed,
        )
        .scalar() or 0
    )

    # Compute AI triage accuracy from confirmed_category or FeedbackLog corrections
    reviewed_tickets = (
        db.query(SupportTicket)
        .filter(SupportTicket.confirmed_category.isnot(None))
        .all()
    )
    reviewed_ids = {t.id for t in reviewed_tickets}
    matching_count = sum(
        1 for t in reviewed_tickets if t.confirmed_category == t.category
    )

    feedback_rows = db.query(FeedbackLog).all()
    extra_feedback = [fb for fb in feedback_rows if fb.ticket_id not in reviewed_ids]
    reviewed_count = len(reviewed_tickets) + len(extra_feedback)
    matching_count += sum(
        1 for fb in extra_feedback if fb.predicted_category == fb.corrected_category
    )

    if reviewed_count >= 5:
        ai_accuracy: float | str = round((matching_count / reviewed_count) * 100, 1)
        insufficient = False
        triage_status = "computed"
    else:
        ai_accuracy = "insufficient data"
        insufficient = True
        triage_status = "insufficient_data"

    booking_trend = []
    for i in range(days):
        day = start + timedelta(days=i)
        day_start = day.replace(hour=0, minute=0, second=0, microsecond=0)
        day_end = day_start + timedelta(days=1)

        day_bookings = (
            db.query(func.count(Booking.id))
            .filter(
                Booking.status == BookingStatus.confirmed,
                Booking.created_at >= day_start,
                Booking.created_at < day_end,
            )
            .scalar() or 0
        )
        day_revenue = (
            db.query(func.sum(Booking.ticket_amount))
            .join(Payment, Payment.booking_id == Booking.id)
            .filter(
                Booking.status == BookingStatus.confirmed,
                Payment.status == PaymentStatus.success,
                Booking.created_at >= day_start,
                Booking.created_at < day_end,
            )
            .scalar() or 0.0
        )
        booking_trend.append({
            "date": day_start.strftime("%d %b"),
            "bookings": day_bookings,
            "revenue": round(float(day_revenue), 2),
        })

    total_tickets = db.query(func.count(SupportTicket.id)).scalar() or 1
    cat_rows = (
        db.query(SupportTicket.category, func.count(SupportTicket.id))
        .filter(SupportTicket.category.isnot(None))
        .group_by(SupportTicket.category)
        .all()
    )
    category_distribution = [
        {
            "category": row[0].value if row[0] else "Unknown",
            "count": row[1],
            "percent": round((row[1] / total_tickets) * 100, 1),
        }
        for row in cat_rows
    ]

    # Fixed query: count DISTINCT bookings and sum per-item ticket revenue (BookingItem.price)
    movie_rows = (
        db.query(
            Movie,
            func.count(func.distinct(Booking.id)),
            func.sum(BookingItem.price),
        )
        .join(Show, Show.movie_id == Movie.id)
        .join(BookingItem, BookingItem.show_id == Show.id)
        .join(Booking, Booking.id == BookingItem.booking_id)
        .filter(Booking.status == BookingStatus.confirmed)
        .group_by(Movie.id)
        .all()
    )
    movie_stats = []
    for movie, booking_count, revenue in movie_rows:
        m_total = (
            db.query(func.count(ShowSeat.id))
            .join(Show, Show.id == ShowSeat.show_id)
            .filter(Show.movie_id == movie.id)
            .scalar() or 0
        )
        m_booked = (
            db.query(func.count(ShowSeat.id))
            .join(Show, Show.id == ShowSeat.show_id)
            .filter(Show.movie_id == movie.id, ShowSeat.status == ShowSeatStatus.booked)
            .scalar() or 0
        )
        movie_stats.append({
            "movie_id": movie.id,
            "title": movie.title,
            "format": movie.format,
            "bookings": int(booking_count or 0),
            "net_revenue": round(float(revenue or 0.0), 2),
            "occupancy": round((m_booked / m_total) * 100, 1) if m_total > 0 else 0.0,
            "status": "Now showing",
        })

    sent_rows = (
        db.query(SupportTicket.sentiment, func.count(SupportTicket.id))
        .filter(SupportTicket.sentiment.isnot(None))
        .group_by(SupportTicket.sentiment)
        .all()
    )
    sentiment_distribution = {row[0].value: row[1] for row in sent_rows if row[0]}

    return AdminAnalyticsResponse(
        total_bookings=total_bookings,
        net_revenue=round(float(net_revenue), 2),
        average_occupancy=average_occupancy,
        open_support_tickets=open_tickets,
        high_priority_tickets=high_priority,
        ai_triage_accuracy=ai_accuracy,
        ai_triage_insufficient_data=insufficient,
        ai_triage_status=triage_status,
        ai_triage_reviewed_count=reviewed_count,
        booking_trend=booking_trend,
        category_distribution=category_distribution,
        movie_stats=movie_stats,
        sentiment_distribution=sentiment_distribution,
    )


@router.get("/admin/analytics", response_model=AdminAnalyticsResponse)
def get_analytics(
    days: int = 7,
    current_user=Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Return platform analytics computed from real database records."""
    return _compute_analytics(days, db)


@router.get("/analytics/dashboard", response_model=AdminAnalyticsResponse)
def get_analytics_dashboard_alias(
    days: int = 7,
    current_user=Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Frontend compatibility alias for /api/admin/analytics."""
    return _compute_analytics(days, db)
