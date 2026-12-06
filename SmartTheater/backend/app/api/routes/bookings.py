"""
Booking routes: create booking, list bookings, cancel booking.

Critical concurrency protection:
- Uses SELECT FOR UPDATE (with_for_update()) to lock show_seat rows during booking.
- UNIQUE constraint on (show_id, seat_id) in show_seats provides DB-level guarantee.
- Temporary pre-booking holds are delegated to Redis (no locked_until column).
"""

import uuid
from datetime import datetime, timezone, timedelta
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.exc import IntegrityError

from app.db.session import get_db
from app.models.user import User
from app.models.theater import Show, ShowSeat, ShowSeatStatus, Screen
from app.models.booking import (
    Booking, BookingItem, BookingStatus,
    Payment, PaymentStatus,
    RefundRequest, RefundStatus,
    DiscountCode,
)
from app.schemas import (
    BookingCreateRequest, BookingResponse, BookingItemResponse,
    PaymentSimulateRequest,
)
from app.api.dependencies import get_current_user
from app.services import seat_lock_service
from app.utils.pagination import paginate_query

router = APIRouter(prefix="/bookings", tags=["Bookings"])


def _ensure_utc(dt: datetime | None) -> datetime | None:
    """Normalize naive datetimes (e.g. from SQLite tests) to UTC-aware."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _generate_booking_reference(created_at: datetime) -> str:
    """Generate a human-readable reference like ST-261016-0842."""
    date_part = created_at.strftime("%d%m%y")
    random_part = str(uuid.uuid4().int)[:4]
    return f"ST-{date_part}-{random_part}"


def _booking_to_response(booking: Booking, db: Session) -> BookingResponse:
    """Convert a Booking ORM object to BookingResponse, adding show/movie info."""
    movie_title = None
    show_datetime = None
    theater_name = None
    screen_number = None

    if booking.items:
        first_item = booking.items[0]
        show = db.query(Show).options(
            joinedload(Show.screen).joinedload(Screen.theater),
            joinedload(Show.movie),
        ).filter(Show.id == first_item.show_id).first()
        if show:
            movie_title = show.movie.title
            show_datetime = show.show_datetime
            theater_name = show.screen.theater.name
            screen_number = show.screen.screen_number

    items = [
        BookingItemResponse(
            id=item.id,
            show_id=item.show_id,
            seat_id=item.seat_id,
            seat_label=item.seat_label,
            seat_type=item.seat_type,
            price=item.price,
        )
        for item in booking.items
    ]

    return BookingResponse(
        id=booking.id,
        reference=booking.reference,
        status=booking.status.value,
        ticket_amount=booking.ticket_amount,
        convenience_fee=booking.convenience_fee,
        gst_amount=booking.gst_amount,
        discount_amount=booking.discount_amount,
        total_amount=booking.total_amount,
        contact_email=booking.contact_email,
        contact_mobile=booking.contact_mobile,
        payment_method=booking.payment_method,
        created_at=booking.created_at,
        items=items,
        movie_title=movie_title,
        show_datetime=show_datetime,
        theater_name=theater_name,
        screen_number=screen_number,
    )


@router.post("", response_model=BookingResponse, status_code=201)
def create_booking(
    payload: BookingCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Create a new Pending booking and a Pending Payment record with Razorpay order ID.
    Temporary seat holds are managed externally in Redis.
    """
    show = db.query(Show).options(
        joinedload(Show.screen).joinedload(Screen.theater),
        joinedload(Show.movie),
    ).filter(Show.id == payload.show_id, Show.is_active == True).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found or no longer active.")

    seat_ids = list(dict.fromkeys(payload.seat_ids))

    seat_lock_service.reconcile_expired_show_seats(db, show_id=show.id)

    show_seats = (
        db.query(ShowSeat)
        .options(joinedload(ShowSeat.seat))
        .filter(ShowSeat.show_id == show.id, ShowSeat.seat_id.in_(seat_ids))
        .with_for_update()
        .all()
    )

    if len(show_seats) != len(seat_ids):
        raise HTTPException(status_code=400, detail="One or more seat IDs are invalid for this show.")

    active_locks = seat_lock_service.get_locked_seat_labels(show.id)
    unavailable = []
    for ss in show_seats:
        if ss.status == ShowSeatStatus.available:
            continue
        if (
            ss.status == ShowSeatStatus.locked_temporary
            and active_locks.get(ss.seat.seat_label) == current_user.id
        ):
            continue
        unavailable.append(ss.seat.seat_label)

    if unavailable:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Seats are no longer available. Please re-select your seats.",
                "unavailable_seats": unavailable,
            },
        )

    seat_labels = [ss.seat.seat_label for ss in show_seats]
    try:
        acquired, conflict_labels, _ = seat_lock_service.acquire_seat_locks(
            show.id, seat_labels, current_user.id
        )
    except seat_lock_service.RedisUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not acquired:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "One or more seats are currently held by another user.",
                "unavailable_seats": conflict_labels,
            },
        )

    # Server-side pricing
    ticket_amount = 0.0
    seat_price_map: dict[str, tuple] = {}
    for ss in show_seats:
        seat = ss.seat
        ticket_amount += ss.price
        seat_price_map[ss.seat_id] = (ss.price, seat.seat_type.value, seat.seat_label)

    convenience_fee = show.convenience_fee
    gst_amount = round(convenience_fee * show.gst_rate, 2)
    subtotal = round(ticket_amount + convenience_fee + gst_amount, 2)

    # Optional discount code validation
    now_utc = datetime.now(timezone.utc)
    discount_code_obj = None
    discount_amount = 0.0
    if payload.discount_code:
        code_str = payload.discount_code.strip().upper()
        discount_code_obj = db.query(DiscountCode).filter(
            DiscountCode.code == code_str,
            DiscountCode.is_active == True,
        ).first()
        if not discount_code_obj:
            raise HTTPException(status_code=400, detail="Invalid or inactive discount code.")
        if discount_code_obj.valid_from and now_utc < _ensure_utc(discount_code_obj.valid_from):
            raise HTTPException(status_code=400, detail="Discount code is not yet valid.")
        if discount_code_obj.valid_until and now_utc > _ensure_utc(discount_code_obj.valid_until):
            raise HTTPException(status_code=400, detail="Discount code has expired.")
        if discount_code_obj.usage_limit is not None and discount_code_obj.times_used >= discount_code_obj.usage_limit:
            raise HTTPException(status_code=400, detail="Discount code usage limit reached.")
        if ticket_amount < discount_code_obj.min_booking_amount:
            raise HTTPException(
                status_code=400,
                detail=f"Minimum ticket amount of {discount_code_obj.min_booking_amount} required for this code.",
            )

        if discount_code_obj.discount_percent:
            discount_amount = round(ticket_amount * (discount_code_obj.discount_percent / 100.0), 2)
            if discount_code_obj.max_discount is not None:
                discount_amount = min(discount_amount, discount_code_obj.max_discount)
        elif discount_code_obj.discount_amount:
            discount_amount = min(discount_code_obj.discount_amount, ticket_amount)

        discount_code_obj.times_used += 1

    total_amount = round(max(0.0, subtotal - discount_amount), 2)

    booking_id = str(uuid.uuid4())
    reference = _generate_booking_reference(now_utc)

    booking = Booking(
        id=booking_id,
        reference=reference,
        user_id=current_user.id,
        status=BookingStatus.pending,
        ticket_amount=ticket_amount,
        convenience_fee=convenience_fee,
        gst_amount=gst_amount,
        discount_code_id=discount_code_obj.id if discount_code_obj else None,
        discount_amount=discount_amount,
        total_amount=total_amount,
        contact_email=payload.contact_email,
        contact_mobile=payload.contact_mobile,
        payment_method=payload.payment_method,
        upi_id=payload.upi_id,
    )
    db.add(booking)

    for seat_id in seat_ids:
        price, seat_type, seat_label = seat_price_map[seat_id]
        db.add(BookingItem(
            booking_id=booking_id,
            show_id=show.id,
            seat_id=seat_id,
            seat_label=seat_label,
            seat_type=seat_type,
            price=price,
        ))

    payment = Payment(
        booking_id=booking_id,
        amount=total_amount,
        status=PaymentStatus.pending,
        razorpay_order_id=f"order_{uuid.uuid4().hex[:14]}",
        signature_verified=False,
        is_simulated=True,
    )
    db.add(payment)

    try:
        db.commit()
        db.refresh(booking)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Booking failed: one or more seats were already reserved. Please re-select.",
        )

    return _booking_to_response(booking, db)


@router.post("/{booking_id}/pay", response_model=BookingResponse)
def simulate_payment(
    booking_id: str,
    payload: PaymentSimulateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Confirm or fail payment for a Pending booking.
    On success, verifies seats are still available under row lock, marks seats booked,
    sets signature_verified, and moves booking to Confirmed.
    """
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if booking.status != BookingStatus.pending:
        raise HTTPException(status_code=409, detail=f"Booking is already in '{booking.status.value}' state.")

    payment = booking.payment
    if not payment:
        raise HTTPException(status_code=500, detail="Payment record missing.")

    now = datetime.now(timezone.utc)

    if payload.simulate_outcome == "success":
        items = booking.items
        seat_ids = [item.seat_id for item in items]
        show_id = items[0].show_id if items else None
        if show_id and seat_ids:
            show_seats = (
                db.query(ShowSeat)
                .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id.in_(seat_ids))
                .with_for_update()
                .all()
            )
            if any(
                ss.status not in (
                    ShowSeatStatus.available,
                    ShowSeatStatus.locked_temporary,
                    ShowSeatStatus.booking_pending,
                )
                for ss in show_seats
            ):
                raise HTTPException(
                    status_code=409,
                    detail="One or more seats were booked by another user before payment completed.",
                )
            for ss in show_seats:
                ss.status = ShowSeatStatus.booked
                ss.booked_by_booking_id = booking_id

        booking.status = BookingStatus.confirmed
        payment.status = PaymentStatus.success
        payment.razorpay_order_id = payload.razorpay_order_id or payment.razorpay_order_id
        payment.razorpay_payment_id = payload.razorpay_payment_id or f"pay_{uuid.uuid4().hex[:14]}"
        payment.signature_verified = True if payload.signature_verified is None else payload.signature_verified

    else:
        booking.status = BookingStatus.cancelled
        payment.status = PaymentStatus.failed
        payment.signature_verified = False
        payment.failure_reason = "Simulated payment failure (demonstration)"
        booking.cancelled_at = now

    db.commit()
    db.refresh(booking)

    # Release Redis temporary locks if any were held for a pending booking
    items = booking.items
    if items:
        try:
            seat_lock_service.release_seat_locks(
                items[0].show_id,
                [item.seat_label for item in items],
                owner_id=current_user.id,
            )
        except seat_lock_service.RedisUnavailableError:
            pass

    return _booking_to_response(booking, db)


@router.get("", response_model=List[BookingResponse])
def list_my_bookings(
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return all bookings for the currently authenticated customer."""
    q = (
        db.query(Booking)
        .filter(Booking.user_id == current_user.id)
        .options(joinedload(Booking.items))
        .order_by(Booking.created_at.desc())
    )
    bookings = paginate_query(q, page=page, page_size=page_size, response=response)
    return [_booking_to_response(b, db) for b in bookings]


@router.get("/{booking_id}", response_model=BookingResponse)
def get_booking(
    booking_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get a specific booking by ID (customer can only see their own)."""
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .options(joinedload(Booking.items))
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    return _booking_to_response(booking, db)


@router.post("/{booking_id}/cancel", response_model=BookingResponse)
def cancel_booking(
    booking_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Cancel a Pending or Confirmed booking within the cancellation cutoff window.
    Creates a Pending RefundRequest for paid bookings.
    """
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .options(joinedload(Booking.items))
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if booking.status not in (BookingStatus.pending, BookingStatus.confirmed):
        raise HTTPException(status_code=409, detail=f"Cannot cancel a booking with status '{booking.status.value}'.")

    if booking.items:
        show = db.query(Show).filter(Show.id == booking.items[0].show_id).first()
        if show:
            cutoff = _ensure_utc(show.show_datetime) - timedelta(hours=show.cancellation_cutoff_hours)
            if datetime.now(timezone.utc) > cutoff:
                raise HTTPException(
                    status_code=409,
                    detail=f"Cancellation window has closed. Cancellations must be made at least {show.cancellation_cutoff_hours} hours before the show.",
                )

    seat_ids = [item.seat_id for item in booking.items]
    show_id = booking.items[0].show_id if booking.items else None
    if show_id and seat_ids:
        db.query(ShowSeat).filter(
            ShowSeat.show_id == show_id,
            ShowSeat.seat_id.in_(seat_ids),
        ).update(
            {ShowSeat.status: ShowSeatStatus.available, ShowSeat.booked_by_booking_id: None},
            synchronize_session=False,
        )

    booking.status = BookingStatus.cancelled
    booking.cancelled_at = datetime.now(timezone.utc)

    if booking.payment and booking.payment.status == PaymentStatus.success:
        booking.payment.status = PaymentStatus.refunded
        refund_amount = max(0.0, round(booking.ticket_amount - booking.discount_amount, 2))
        db.add(RefundRequest(
            booking_id=booking.id,
            amount=refund_amount,
            status=RefundStatus.pending,
            reason="Customer cancellation",
        ))

    db.commit()
    db.refresh(booking)

    # Release Redis temporary locks if any were held for a pending booking
    items = booking.items
    if items:
        try:
            seat_lock_service.release_seat_locks(
                items[0].show_id,
                [item.seat_label for item in items],
                owner_id=current_user.id,
            )
        except seat_lock_service.RedisUnavailableError:
            pass

    return _booking_to_response(booking, db)
