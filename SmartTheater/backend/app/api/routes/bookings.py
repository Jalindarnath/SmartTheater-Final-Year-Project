"""
Booking routes: create (requires Redis locks), payment-order, e-ticket, list/filter, cancel.
"""

import hashlib
import html as html_lib
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import (
    assert_theater_access,
    get_current_user,
    get_scoped_theater_id,
    is_theater_scoped,
    require_admin,
    require_booking_staff,
    require_staff,
    require_ticket_validator,
)
from zoneinfo import ZoneInfo
from app.services.lifecycle_service import get_theater_policy_dict
from app.services.notification_service import notify_user, notify_theater_admins
from app.core.config import settings
from app.db.session import get_db
from app.models.booking import (
    Booking,
    BookingItem,
    BookingStatus,
    DiscountCode,
    Payment,
    PaymentStatus,
    RefundRequest,
    RefundStatus,
)
from app.models.theater import Screen, Seat, Show, ShowSeat, ShowSeatStatus
from app.models.theater_ops import TheaterPayoutAccount
from app.models.user import User, UserRole
from app.schemas import (
    AdminPaymentResponse,
    BookingCreateRequest,
    BookingItemResponse,
    BookingResponse,
    CounterBookingCreateRequest,
    ETicketResponse,
    MockPayRequest,
    PaymentOrderResponse,
    PaymentSimulateRequest,
    PaymentSummaryResponse,
    QRValidateRequest,
    QRValidateResponse,
    RefundSummaryResponse,
)
from app.services import email_service, payment_service, seat_lock_service
from app.services.activity_service import record_activity
from app.utils.pagination import paginate_query
from app.utils.rate_limit import rate_limit_dependency

router = APIRouter(prefix="/bookings", tags=["Bookings"])
staff_admin_router = APIRouter(tags=["Admin Bookings & Payments"])


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _compute_route_split(db: Session, booking: Booking) -> tuple[float, float, str | None]:
    """
    Compute direct theater settlement share vs SmartTheater platform fee.
    - Ticket net (ticket_amount - discount_amount) minus optional commission % -> theater_share
    - Convenience fee + GST + commission % -> platform_fee
    Returns (theater_share_amount, platform_fee_amount, razorpay_linked_account_id | None).
    """
    ticket_net = max(0.0, float(booking.ticket_amount or 0.0) - float(booking.discount_amount or 0.0))
    payout = (
        db.query(TheaterPayoutAccount)
        .filter(TheaterPayoutAccount.theater_id == booking.theater_id)
        .first()
        if booking.theater_id
        else None
    )
    commission_pct = float(payout.platform_commission_percent or 0.0) if payout else 0.0
    commission = round(ticket_net * (commission_pct / 100.0), 2)
    theater_share = round(max(0.0, min(ticket_net - commission, float(booking.total_amount or 0.0))), 2)
    platform_fee = round(max(0.0, float(booking.total_amount or 0.0) - theater_share), 2)
    linked_acc = (
        payout.razorpay_linked_account_id
        if (
            payout
            and payout.settlement_enabled
            and payout.kyc_status == "Verified"
            and payout.razorpay_linked_account_id
        )
        else None
    )
    return theater_share, platform_fee, linked_acc


def _generate_booking_reference(created_at: datetime) -> str:
    date_part = created_at.strftime("%d%m%y")
    random_part = str(uuid.uuid4().int)[:4]
    return f"ST-{date_part}-{random_part}"


def _generate_qr_token() -> str:
    return f"ST-{uuid.uuid4().hex[:24].upper()}"


def _build_qr_svg(payload_str: str) -> str:
    """Generate a real ISO/IEC 18004 scannable QR code SVG via segno."""
    try:
        import segno
        qr = segno.make(payload_str, error="m")
        return qr.svg_inline(scale=5, border=2, dark="#0f172a", light="#ffffff")
    except Exception:
        digest = hashlib.sha256(payload_str.encode("utf-8")).digest()
        cells = []
        size = 10
        for r in range(size):
            for c in range(size):
                in_tl = r < 3 and c < 3
                in_tr = r < 3 and c >= size - 3
                in_bl = r >= size - 3 and c < 3
                filled = True if (in_tl or in_tr or in_bl) else bool(digest[(r * size + c) % len(digest)] & 1)
                if filled:
                    cells.append(f'<rect x="{c * 10}" y="{r * 10}" width="9" height="9" fill="#0f172a"/>')
        return (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="160" height="160">'
            '<rect width="100" height="100" fill="#ffffff"/>'
            + "".join(cells)
            + "</svg>"
        )


def _booking_to_response(booking: Booking, db: Session) -> BookingResponse:
    movie_title = None
    show_datetime = None
    theater_name = None
    theater_slug = None
    screen_number = None
    cancellation_cutoff_hours = None

    if booking.items:
        first_item = booking.items[0]
        show = (
            db.query(Show)
            .options(
                joinedload(Show.screen).joinedload(Screen.theater),
                joinedload(Show.movie),
            )
            .filter(Show.id == first_item.show_id)
            .first()
        )
        if show:
            movie_title = show.movie.title
            show_datetime = show.show_datetime
            theater_name = show.screen.theater.name
            theater_slug = show.screen.theater.slug
            screen_number = show.screen.screen_number
            cancellation_cutoff_hours = show.cancellation_cutoff_hours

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

    refund_summary = None
    refunds_list = getattr(booking, "refund_requests", None) or []
    if refunds_list:
        latest_refund = max(refunds_list, key=lambda r: r.created_at or datetime.min.replace(tzinfo=timezone.utc))
        refund_summary = RefundSummaryResponse(
            id=latest_refund.id,
            status=latest_refund.status.value,
            amount=latest_refund.amount,
            decided_at=latest_refund.reviewed_at,
            reason=latest_refund.reason,
            flagged_for_review=bool(latest_refund.flagged_for_review),
        )

    cancellation_message = None
    if booking.status == BookingStatus.cancelled:
        if refund_summary is not None:
            if refund_summary.status == RefundStatus.pending.value:
                cancellation_message = "Booking cancelled. Refund request is pending staff approval."
            elif refund_summary.status == RefundStatus.approved.value:
                cancellation_message = "Booking cancelled. Refund request approved."
            else:
                cancellation_message = "Booking cancelled. Refund request rejected."
        else:
            cancellation_message = "Booking cancelled."

    payment_summary = None
    pay_obj = getattr(booking, "payment", None)
    if pay_obj is not None:
        payment_summary = PaymentSummaryResponse(
            id=pay_obj.id,
            status=pay_obj.status.value if hasattr(pay_obj.status, "value") else str(pay_obj.status),
            amount=pay_obj.amount,
            currency=pay_obj.currency,
            razorpay_order_id=pay_obj.razorpay_order_id,
            razorpay_payment_id=pay_obj.razorpay_payment_id,
            signature_verified=bool(pay_obj.signature_verified),
            is_simulated=bool(pay_obj.is_simulated),
            failure_reason=pay_obj.failure_reason,
            created_at=pay_obj.created_at,
        )

    user_obj = getattr(booking, "user", None)

    return BookingResponse(
        id=booking.id,
        reference=booking.reference,
        user_id=booking.user_id,
        theater_id=booking.theater_id,
        booking_source=getattr(booking, "booking_source", "online") or "online",
        qr_token=getattr(booking, "qr_token", None),
        checked_in_at=getattr(booking, "checked_in_at", None),
        customer_name=user_obj.full_name if user_obj else None,
        customer_email=user_obj.email if user_obj else booking.contact_email,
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
        theater_slug=theater_slug,
        screen_number=screen_number,
        cancellation_cutoff_hours=cancellation_cutoff_hours,
        payment=payment_summary,
        refund_request=refund_summary,
        cancellation_message=cancellation_message,
    )


def finalize_verified_payment(
    db: Session,
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
) -> tuple[Booking, bool, bool]:
    """
    Transactional payment finalization shared by /payments/verify and /payments/webhook.
    Returns (booking, already_processed, flagged_late_refund).
    """
    payment = db.query(Payment).filter(Payment.razorpay_order_id == razorpay_order_id).first()
    if not payment:
        raise HTTPException(status_code=404, detail="Payment order not found.")

    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items))
        .filter(Booking.id == payment.booking_id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")

    if payment.status == PaymentStatus.success and booking.status == BookingStatus.confirmed:
        return booking, True, False
    if booking.status == BookingStatus.cancelled:
        # Never resurrect a cancelled booking on a late webhook; ensure at most one refund request exists
        existing_refund = db.query(RefundRequest).filter(RefundRequest.booking_id == booking.id).first()
        payment.status = PaymentStatus.success
        payment.razorpay_payment_id = razorpay_payment_id
        payment.signature_verified = True
        if not existing_refund:
            db.add(RefundRequest(
                id=str(uuid.uuid4()),
                booking_id=booking.id,
                amount=booking.total_amount,
                status=RefundStatus.pending,
                flagged_for_review=True,
                reason="Late payment captured after booking was cancelled.",
            ))
            db.commit()
            db.refresh(booking)
            return booking, False, True
        db.commit()
        db.refresh(booking)
        return booking, True, False
    if payment.status == PaymentStatus.success and booking.status == BookingStatus.expired:
        existing_refund = db.query(RefundRequest).filter(RefundRequest.booking_id == booking.id).first()
        if existing_refund:
            return booking, True, True

    items = booking.items
    seat_ids = [item.seat_id for item in items]
    show_id = items[0].show_id if items else None

    if show_id and seat_ids:
        sorted_ids = sorted(set(seat_ids))
        show_seats = (
            db.execute(
                select(ShowSeat)
                .where(ShowSeat.show_id == show_id, ShowSeat.seat_id.in_(sorted_ids))
                .order_by(ShowSeat.seat_id)
                .with_for_update(of=ShowSeat)
            )
            .scalars()
            .all()
        )
        seat_map = {s.id: s for s in db.query(Seat).filter(Seat.id.in_(sorted_ids)).all()}
    else:
        show_seats = []
        seat_map = {}

    active_locks = seat_lock_service.get_locked_seat_labels(show_id) if show_id else {}

    # Determine if all seats are still confirmable for this booking
    seats_confirmable = True
    for ss in show_seats:
        seat_label = seat_map[ss.seat_id].seat_label
        holder = active_locks.get(seat_label)
        if ss.status in (ShowSeatStatus.locked_temporary, ShowSeatStatus.booking_pending):
            if holder is not None and holder != booking.user_id:
                seats_confirmable = False
                break
        elif ss.status == ShowSeatStatus.available:
            # Lock expired: allow confirmation ONLY if nobody else acquired the seat
            if holder is not None and holder != booking.user_id:
                seats_confirmable = False
                break
        else:
            seats_confirmable = False
            break

    payment.status = PaymentStatus.success
    payment.razorpay_payment_id = razorpay_payment_id
    payment.signature_verified = True

    if seats_confirmable:
        for ss in show_seats:
            ss.status = ShowSeatStatus.booked
            ss.booked_by_booking_id = booking.id
        booking.status = BookingStatus.confirmed
        # Ensure Razorpay Route split-settlement columns are always recorded on payment confirmation
        if payment.theater_share_amount is None:
            th_share, pl_fee, linked_acc = _compute_route_split(db, booking)
            payment.theater_share_amount = th_share
            payment.platform_fee_amount = pl_fee
            if linked_acc and not payment.linked_account_id:
                payment.linked_account_id = linked_acc
            if linked_acc and not payment.transfer_id:
                payment.transfer_id = f"trf_mock_{uuid.uuid4().hex[:12]}" if payment.is_simulated else None
        payment.settlement_status = "scheduled" if payment.transfer_id else "pending"
        notify_user(
            db,
            user_id=booking.user_id,
            theater_id=booking.theater_id,
            category="booking",
            title=f"Booking Confirmed ({booking.reference})",
            message=f"Your booking {booking.reference} for ₹{booking.total_amount:.2f} is confirmed. Show your QR ticket at entry!",
            link=f"/booking/confirmation/{booking.id}",
        )
        notify_theater_admins(
            db,
            theater_id=booking.theater_id,
            category="booking",
            title=f"New Online Booking ({booking.reference})",
            message=f"Confirmed booking {booking.reference} (₹{booking.total_amount:.2f}).",
            link="/bookings",
        )
        db.commit()
        db.refresh(booking)

        if show_id and show_seats:
            try:
                seat_lock_service.release_seat_locks(
                    show_id,
                    [seat_map[ss.seat_id].seat_label for ss in show_seats],
                    owner_id=booking.user_id,
                )
            except seat_lock_service.RedisUnavailableError:
                pass
        return booking, False, False

    # Late payment after expiry where seats were taken -> flag RefundRequest for review (idempotent)
    booking.status = BookingStatus.expired
    existing_refund = db.query(RefundRequest).filter(RefundRequest.booking_id == booking.id).first()
    if not existing_refund:
        db.add(RefundRequest(
            id=str(uuid.uuid4()),
            booking_id=booking.id,
            amount=booking.total_amount,
            status=RefundStatus.pending,
            flagged_for_review=True,
            reason="Late payment captured after seat hold expired; seats no longer available.",
        ))
    db.commit()
    db.refresh(booking)

    if not existing_refund:
        try:
            email_service.send_email(
                to_email=booking.contact_email,
                subject=f"SmartTheater Booking {booking.reference} — Refund Review Initiated",
                body=(
                    f"Your payment for {booking.reference} arrived after your seat hold expired and the seats "
                    f"were no longer available. A refund request of ₹{booking.total_amount:.2f} has been flagged for review."
                ),
            )
        except Exception:
            pass
    return booking, bool(existing_refund), True


@router.post("", response_model=BookingResponse, status_code=201)
def create_booking(
    payload: BookingCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Create a Pending booking. Requires that the caller owns live Redis locks for every seat.
    Computes ticket total, convenience fee, GST, and optional discount code server-side.
    """
    show = (
        db.query(Show)
        .options(
            joinedload(Show.screen).joinedload(Screen.theater),
            joinedload(Show.movie),
        )
        .filter(Show.id == payload.show_id, Show.is_active == True)
        .first()
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found or no longer active.")
    if getattr(show, "show_status", "Active") in ("Cancelled", "Completed"):
        raise HTTPException(status_code=409, detail=f"Bookings are closed: show status is '{show.show_status}'.")
    if show.screen and show.screen.theater and (
        not show.screen.theater.is_active or getattr(show.screen.theater, "status", "Active") != "Active"
    ):
        raise HTTPException(status_code=409, detail="This theater is not currently accepting online bookings.")
    now_check = datetime.now(timezone.utc)
    if show.booking_open_at and now_check < _ensure_utc(show.booking_open_at):
        raise HTTPException(status_code=409, detail="Booking window for this show has not opened yet.")
    if show.booking_close_at and now_check > _ensure_utc(show.booking_close_at):
        raise HTTPException(status_code=409, detail="Booking window for this show has closed.")

    seat_ids = list(dict.fromkeys(payload.seat_ids))
    policy = get_theater_policy_dict(db, show.screen.theater_id if show.screen else None)
    if len(seat_ids) > int(policy.get("max_seats_per_booking", 10)):
        raise HTTPException(
            status_code=422,
            detail=f"This theater allows at most {policy['max_seats_per_booking']} seats per booking.",
        )

    try:
        seat_lock_service.reconcile_expired_show_seats(db, show_id=show.id)
        active_locks = seat_lock_service.get_locked_seat_labels(show.id)
        if not seat_lock_service.is_redis_healthy():
            raise seat_lock_service.RedisUnavailableError("Redis is unavailable.")
    except seat_lock_service.RedisUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    sorted_seat_ids = sorted(seat_ids)
    show_seats = (
        db.execute(
            select(ShowSeat)
            .where(ShowSeat.show_id == show.id, ShowSeat.seat_id.in_(sorted_seat_ids))
            .order_by(ShowSeat.seat_id)
            .with_for_update(of=ShowSeat)
        )
        .scalars()
        .all()
    )
    if len(show_seats) != len(seat_ids):
        raise HTTPException(status_code=400, detail="One or more seat IDs are invalid for this show.")

    seat_map = {s.id: s for s in db.query(Seat).filter(Seat.id.in_(sorted_seat_ids)).all()}

    missing_locks = [
        seat_map[ss.seat_id].seat_label
        for ss in show_seats
        if active_locks.get(seat_map[ss.seat_id].seat_label) != current_user.id
    ]
    if missing_locks:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Caller must hold live Redis locks for all requested seats before booking.",
                "unlocked_or_expired_seats": missing_locks,
            },
        )

    unavailable = [
        seat_map[ss.seat_id].seat_label
        for ss in show_seats
        if ss.status not in (ShowSeatStatus.available, ShowSeatStatus.locked_temporary)
    ]
    if unavailable:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Seats are no longer available for booking.",
                "unavailable_seats": unavailable,
            },
        )

    # Guard against concurrent duplicate bookings for the same locked seats
    existing_active = (
        db.query(BookingItem)
        .join(Booking, Booking.id == BookingItem.booking_id)
        .filter(
            BookingItem.show_id == show.id,
            BookingItem.seat_id.in_(sorted_seat_ids),
            Booking.status.in_([BookingStatus.pending, BookingStatus.confirmed]),
        )
        .all()
    )
    if existing_active:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "One or more seats already belong to an active pending or confirmed booking.",
                "unavailable_seats": [bi.seat_label for bi in existing_active],
            },
        )

    ist_show_dt = _ensure_utc(show.show_datetime).astimezone(ZoneInfo("Asia/Kolkata"))
    is_weekend = ist_show_dt.weekday() in (5, 6)
    wk_mult = float(getattr(show, "weekend_multiplier", 1.0) or 1.0) if is_weekend else 1.0

    ticket_amount = 0.0
    seat_price_map: dict[str, tuple] = {}
    for ss in show_seats:
        seat = seat_map[ss.seat_id]
        eff_price = round(ss.price * wk_mult, 2)
        ticket_amount += eff_price
        seat_price_map[ss.seat_id] = (eff_price, seat.seat_type.value, seat.seat_label)

    convenience_fee = show.convenience_fee if show.convenience_fee is not None else float(policy.get("convenience_fee", settings.DEFAULT_CONVENIENCE_FEE))
    gst_rate = show.gst_rate if show.gst_rate is not None else float(policy.get("gst_rate", settings.DEFAULT_GST_RATE))
    gst_amount = round(convenience_fee * gst_rate, 2)
    subtotal = round(ticket_amount + convenience_fee + gst_amount, 2)

    now_utc = datetime.now(timezone.utc)
    discount_code_obj = None
    discount_amount = 0.0
    if payload.discount_code:
        code_str = payload.discount_code.strip().upper()
        discount_code_obj = (
            db.query(DiscountCode)
            .filter(
                DiscountCode.code == code_str,
                DiscountCode.is_active == True,
            )
            .with_for_update()
            .first()
        )
        if not discount_code_obj:
            raise HTTPException(status_code=400, detail="Invalid or inactive discount code.")
        show_theater_id = show.screen.theater_id if show.screen else None
        if discount_code_obj.theater_id and show_theater_id and discount_code_obj.theater_id != show_theater_id:
            raise HTTPException(status_code=400, detail="This promo code is not valid for the selected theater.")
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
        theater_id=show.screen.theater_id if show.screen else None,
        booking_source="online",
        qr_token=_generate_qr_token(),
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

    db.add(Payment(
        booking_id=booking_id,
        amount=total_amount,
        status=PaymentStatus.pending,
        razorpay_order_id=f"order_{uuid.uuid4().hex[:14]}",
        signature_verified=False,
        is_simulated=settings.MOCK_PAYMENTS,
    ))

    try:
        db.commit()
        db.refresh(booking)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Booking failed: one or more seats were already reserved.",
        )

    return _booking_to_response(booking, db)


@router.post(
    "/{booking_id}/payment-order",
    response_model=PaymentOrderResponse,
    dependencies=[Depends(rate_limit_dependency("payment_order", lambda: settings.RATELIMIT_PAYMENT_PER_MIN, 60))],
)
def create_payment_order(
    booking_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Create a Razorpay (or mock) order and transition ShowSeats to Booking_Pending."""
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items), joinedload(Booking.payment))
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if booking.status != BookingStatus.pending:
        raise HTTPException(status_code=409, detail=f"Booking is in '{booking.status.value}' state.")

    if booking.items:
        show_id = booking.items[0].show_id
        seat_ids = [item.seat_id for item in booking.items]
        existing_seats = (
            db.query(ShowSeat)
            .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id.in_(seat_ids))
            .all()
        )
        for ss in existing_seats:
            if ss.status == ShowSeatStatus.booked and ss.booked_by_booking_id != booking.id:
                raise HTTPException(
                    status_code=409,
                    detail="One or more seats in this booking are no longer available.",
                )
            if ss.status == ShowSeatStatus.maintenance_blocked:
                raise HTTPException(
                    status_code=409,
                    detail="One or more seats in this booking are blocked for maintenance.",
                )

    theater_share, platform_fee, linked_account_id = _compute_route_split(db, booking)
    try:
        order = payment_service.create_order(
            amount_inr=booking.total_amount,
            receipt=booking.reference,
            transfer_account_id=linked_account_id,
            transfer_amount_inr=theater_share if linked_account_id else None,
            transfer_notes={
                "booking_reference": booking.reference,
                "theater_id": booking.theater_id or "",
            },
        )
    except payment_service.PaymentProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    payment = booking.payment
    if not payment:
        payment = Payment(booking_id=booking.id, amount=booking.total_amount, status=PaymentStatus.pending)
        db.add(payment)

    payment.razorpay_order_id = order["id"]
    payment.is_simulated = bool(order.get("is_mock", False))
    payment.theater_share_amount = theater_share
    payment.platform_fee_amount = platform_fee
    payment.linked_account_id = linked_account_id
    transfers = order.get("transfers") or []
    if transfers and isinstance(transfers, list) and transfers[0].get("id"):
        payment.transfer_id = transfers[0]["id"]
        payment.settlement_status = "scheduled"
    else:
        payment.transfer_id = None
        payment.settlement_status = "pending"

    if booking.items:
        show_id = booking.items[0].show_id
        seat_ids = [item.seat_id for item in booking.items]
        show_seats = (
            db.query(ShowSeat)
            .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id.in_(seat_ids))
            .all()
        )
        for ss in show_seats:
            if ss.status in (ShowSeatStatus.available, ShowSeatStatus.locked_temporary):
                ss.status = ShowSeatStatus.booking_pending

    db.commit()

    return PaymentOrderResponse(
        booking_id=booking.id,
        razorpay_order_id=order["id"],
        amount=booking.total_amount,
        amount_paise=int(order["amount"]),
        currency=order.get("currency", "INR"),
        payment_mode=order.get("payment_mode", "mock"),
        key_id=order.get("key_id"),
        is_mock=bool(order.get("is_mock", False)),
    )


def _fail_booking_payment(
    db: Session,
    *,
    booking: Booking,
    payment: Payment,
    owner_id: str,
    failure_reason: str,
) -> Booking:
    now = datetime.now(timezone.utc)
    booking.status = BookingStatus.cancelled
    booking.cancelled_at = now
    payment.status = PaymentStatus.failed
    payment.signature_verified = False
    payment.failure_reason = failure_reason

    if booking.discount_code_id:
        dc = db.query(DiscountCode).filter(DiscountCode.id == booking.discount_code_id).first()
        if dc and dc.times_used > 0:
            dc.times_used -= 1

    if booking.items:
        show_id = booking.items[0].show_id
        seat_ids = [item.seat_id for item in booking.items]
        active_locks = seat_lock_service.get_locked_seat_labels(show_id)
        seat_labels = {item.seat_id: item.seat_label for item in booking.items}
        show_seats = db.query(ShowSeat).filter(
            ShowSeat.show_id == show_id,
            ShowSeat.seat_id.in_(seat_ids),
            ShowSeat.status.in_([ShowSeatStatus.locked_temporary, ShowSeatStatus.booking_pending]),
        ).all()
        for ss in show_seats:
            holder = active_locks.get(seat_labels.get(ss.seat_id, ""))
            if ss.booked_by_booking_id == booking.id or holder in (None, owner_id):
                ss.status = ShowSeatStatus.available
                ss.booked_by_booking_id = None

    db.commit()
    db.refresh(booking)

    if booking.items:
        try:
            seat_lock_service.release_seat_locks(
                booking.items[0].show_id,
                [item.seat_label for item in booking.items],
                owner_id=owner_id,
            )
        except seat_lock_service.RedisUnavailableError:
            pass
    return booking


@router.post("/{booking_id}/mock-pay")
def mock_pay_booking(
    booking_id: str,
    payload: MockPayRequest = MockPayRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Offline mock payment endpoint running the exact same server-side finalization
    path as /payments/verify. Disabled (404) when MOCK_PAYMENTS is off or ENV=production.
    """
    if not settings.MOCK_PAYMENTS or settings.ENV.lower() == "production":
        raise HTTPException(status_code=404, detail="Endpoint not available.")

    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items), joinedload(Booking.payment))
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if booking.status != BookingStatus.pending:
        raise HTTPException(status_code=409, detail=f"Booking is already in '{booking.status.value}' state.")

    payment = booking.payment
    if not payment:
        payment = Payment(
            booking_id=booking.id,
            amount=booking.total_amount,
            status=PaymentStatus.pending,
            razorpay_order_id=f"order_mock_{uuid.uuid4().hex[:12]}",
            is_simulated=True,
        )
        db.add(payment)
        db.commit()
        db.refresh(payment)

    if payload.outcome == "failure":
        _fail_booking_payment(
            db,
            booking=booking,
            payment=payment,
            owner_id=current_user.id,
            failure_reason="Mock payment failure",
        )
        return {
            "booking_id": booking.id,
            "reference": booking.reference,
            "status": booking.status.value,
            "payment_mode": "mock",
            "outcome": "failure",
        }

    order_id = payment.razorpay_order_id or f"order_mock_{uuid.uuid4().hex[:12]}"
    payment.razorpay_order_id = order_id
    db.commit()
    booking, already_processed, flagged_late_refund = finalize_verified_payment(
        db,
        razorpay_order_id=order_id,
        razorpay_payment_id=f"pay_mock_{uuid.uuid4().hex[:12]}",
    )
    return {
        "booking_id": booking.id,
        "reference": booking.reference,
        "status": booking.status.value,
        "signature_verified": True,
        "already_processed": already_processed,
        "flagged_for_refund_review": flagged_late_refund,
        "payment_mode": "mock",
    }


@router.post("/{booking_id}/pay", response_model=BookingResponse)
def simulate_payment(
    booking_id: str,
    payload: PaymentSimulateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Demo/legacy simulated payment endpoint for Pending bookings (disabled when MOCK_PAYMENTS is off)."""
    if not settings.MOCK_PAYMENTS or settings.ENV.lower() == "production":
        raise HTTPException(status_code=404, detail="Endpoint not available.")
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items), joinedload(Booking.payment))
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

    if payload.simulate_outcome == "success":
        if payload.razorpay_order_id and payment.razorpay_order_id and payload.razorpay_order_id != payment.razorpay_order_id:
            raise HTTPException(status_code=403, detail="Order ID does not belong to this booking.")
        order_id = payment.razorpay_order_id
        payment_id = payload.razorpay_payment_id or f"pay_mock_{uuid.uuid4().hex[:12]}"
        booking, _, _ = finalize_verified_payment(
            db,
            razorpay_order_id=order_id,
            razorpay_payment_id=payment_id,
        )
        return _booking_to_response(booking, db)

    # Failure: release seats & cancel booking
    now = datetime.now(timezone.utc)
    booking.status = BookingStatus.cancelled
    booking.cancelled_at = now
    payment.status = PaymentStatus.failed
    payment.signature_verified = False
    payment.failure_reason = "Simulated payment failure"

    if booking.discount_code_id:
        dc = db.query(DiscountCode).filter(DiscountCode.id == booking.discount_code_id).first()
        if dc and dc.times_used > 0:
            dc.times_used -= 1

    if booking.items:
        show_id = booking.items[0].show_id
        seat_ids = [item.seat_id for item in booking.items]
        active_locks = seat_lock_service.get_locked_seat_labels(show_id)
        seat_labels = {item.seat_id: item.seat_label for item in booking.items}
        show_seats = db.query(ShowSeat).filter(
            ShowSeat.show_id == show_id,
            ShowSeat.seat_id.in_(seat_ids),
            ShowSeat.status.in_([ShowSeatStatus.locked_temporary, ShowSeatStatus.booking_pending]),
        ).all()
        for ss in show_seats:
            holder = active_locks.get(seat_labels.get(ss.seat_id, ""))
            if ss.booked_by_booking_id == booking.id or holder in (None, current_user.id):
                ss.status = ShowSeatStatus.available
                ss.booked_by_booking_id = None

    db.commit()
    db.refresh(booking)

    if booking.items:
        try:
            seat_lock_service.release_seat_locks(
                booking.items[0].show_id,
                [item.seat_label for item in booking.items],
                owner_id=current_user.id,
            )
        except seat_lock_service.RedisUnavailableError:
            pass

    return _booking_to_response(booking, db)


@router.get("/{booking_id}/ticket", response_model=ETicketResponse)
def get_booking_ticket(
    booking_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return the digital e-ticket (reference + QR code) for a Confirmed booking."""
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items))
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if booking.status != BookingStatus.confirmed:
        raise HTTPException(status_code=409, detail="E-ticket is available only for Confirmed bookings.")

    resp = _booking_to_response(booking, db)
    theater_address = None
    if booking.items:
        sh = (
            db.query(Show)
            .options(joinedload(Show.screen).joinedload(Screen.theater))
            .filter(Show.id == booking.items[0].show_id)
            .first()
        )
        if sh and sh.screen and sh.screen.theater:
            theater_address = f"{sh.screen.theater.location}, {sh.screen.theater.city}"
    if not booking.qr_token:
        booking.qr_token = _generate_qr_token()
        db.commit()
    seat_labels = [item.seat_label for item in booking.items]
    qr_payload = f"SMARTTHEATER|{booking.qr_token}|{booking.reference}|{','.join(seat_labels)}"
    return ETicketResponse(
        booking_id=booking.id,
        reference=booking.reference,
        qr_token=booking.qr_token,
        booking_source=getattr(booking, "booking_source", "online") or "online",
        checked_in_at=getattr(booking, "checked_in_at", None),
        status=booking.status.value,
        movie_title=resp.movie_title,
        theater_name=resp.theater_name,
        theater_address=theater_address,
        theater_slug=resp.theater_slug,
        screen_number=resp.screen_number,
        show_datetime=resp.show_datetime,
        seats=seat_labels,
        total_amount=booking.total_amount,
        qr_payload=qr_payload,
        qr_svg=_build_qr_svg(qr_payload),
    )


@router.get("", response_model=List[BookingResponse])
def list_my_bookings(
    response: Response,
    booking_filter: Optional[str] = Query(None, alias="filter", pattern=r"^(upcoming|past|cancelled)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return bookings for the authenticated customer, with optional upcoming/past/cancelled filter."""
    q = (
        db.query(Booking)
        .filter(Booking.user_id == current_user.id)
        .options(joinedload(Booking.items), joinedload(Booking.refund_requests))
        .order_by(Booking.created_at.desc())
    )
    if booking_filter == "cancelled":
        q = q.filter(Booking.status.in_([BookingStatus.cancelled, BookingStatus.expired]))
        bookings = paginate_query(q, page=page, page_size=page_size, response=response)
        return [_booking_to_response(b, db) for b in bookings]

    if booking_filter in ("upcoming", "past"):
        now = datetime.now(timezone.utc)
        all_rows = q.filter(Booking.status.in_([BookingStatus.confirmed, BookingStatus.pending])).all()
        filtered = []
        for b in all_rows:
            resp = _booking_to_response(b, db)
            show_dt = _ensure_utc(resp.show_datetime)
            is_upcoming = show_dt is None or show_dt > now
            if (booking_filter == "upcoming" and is_upcoming) or (
                booking_filter == "past" and not is_upcoming and b.status == BookingStatus.confirmed
            ):
                filtered.append(resp)
        total = len(filtered)
        offset = (page - 1) * page_size
        response.headers["X-Total-Count"] = str(total)
        response.headers["X-Page"] = str(page)
        response.headers["X-Page-Size"] = str(page_size)
        return filtered[offset : offset + page_size]

    bookings = paginate_query(q, page=page, page_size=page_size, response=response)
    return [_booking_to_response(b, db) for b in bookings]


class BookingRescheduleRequest(BaseModel):
    new_show_id: str
    new_seat_ids: List[str] = Field(..., min_length=1, max_length=10)


@router.get("/{booking_id}/receipt")
def download_booking_receipt(
    booking_id: str,
    format: str = Query("html", pattern=r"^(html|json)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Download a printable tax receipt (HTML) or structured invoice (JSON) for a booking."""
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items), joinedload(Booking.payment), joinedload(Booking.user))
        .filter(Booking.id == booking_id)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if current_user.role == UserRole.customer and booking.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied.")
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, booking.theater_id)

    resp = _booking_to_response(booking, db)
    pay = booking.payment
    invoice_data = {
        "invoice_no": f"INV-{booking.reference}",
        "booking_reference": booking.reference,
        "booking_source": resp.booking_source,
        "status": resp.status,
        "theater_name": resp.theater_name,
        "movie_title": resp.movie_title,
        "screen_number": resp.screen_number,
        "show_datetime": resp.show_datetime.isoformat() if resp.show_datetime else None,
        "seats": [i.seat_label for i in booking.items],
        "ticket_amount": booking.ticket_amount,
        "convenience_fee": booking.convenience_fee,
        "gst_amount": booking.gst_amount,
        "discount_amount": booking.discount_amount,
        "total_amount": booking.total_amount,
        "payment_status": pay.status.value if pay else None,
        "payment_method": booking.payment_method,
        "payment_id": pay.razorpay_payment_id if pay else None,
        "customer_email": booking.contact_email,
        "qr_token": booking.qr_token,
        "issued_at": booking.created_at.isoformat() if booking.created_at else None,
    }
    if format == "json":
        return invoice_data

    seats_str = html_lib.escape(", ".join(invoice_data["seats"]) or "—")
    esc_theater = html_lib.escape(str(resp.theater_name or "SmartTheater"))
    esc_ref = html_lib.escape(str(booking.reference or ""))
    esc_inv = html_lib.escape(str(invoice_data["invoice_no"] or ""))
    esc_movie = html_lib.escape(str(resp.movie_title or "—"))
    esc_screen = html_lib.escape(str(resp.screen_number or "—"))
    esc_channel = html_lib.escape(str(resp.booking_source or "").upper())
    esc_status = html_lib.escape(str(resp.status or ""))
    esc_qr = html_lib.escape(str(booking.qr_token or "—"))
    esc_pay_status = html_lib.escape(str(invoice_data["payment_status"] or "—"))
    esc_pay_method = html_lib.escape(str(booking.payment_method or "—"))
    esc_email = html_lib.escape(str(booking.contact_email or ""))
    html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Receipt {esc_ref}</title>
<style>
  body{{font-family:Segoe UI,Arial,sans-serif;background:#f8fafc;color:#0f172a;padding:32px;}}
  .card{{max-width:640px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;}}
  .row{{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f1f5f9;font-size:14px;}}
  .total{{font-size:18px;font-weight:800;color:#0f766e;border-bottom:none;padding-top:14px;}}
  h1{{margin:0 0 4px;font-size:22px;}} .muted{{color:#64748b;font-size:13px;}}
  @media print{{body{{background:#fff;padding:0;}}.noprint{{display:none;}}}}
</style></head><body><div class="card">
  <h1>{esc_theater}</h1>
  <div class="muted">Tax Receipt · Invoice {esc_inv} · Ref {esc_ref}</div>
  <hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;">
  <div class="row"><span>Movie</span><strong>{esc_movie}</strong></div>
  <div class="row"><span>Screen / Seats</span><strong>Screen {esc_screen} · {seats_str}</strong></div>
  <div class="row"><span>Channel / Status</span><strong>{esc_channel} · {esc_status}</strong></div>
  <div class="row"><span>QR Token</span><code>{esc_qr}</code></div>
  <div class="row"><span>Ticket Subtotal</span><span>₹{booking.ticket_amount:.2f}</span></div>
  <div class="row"><span>Convenience Fee</span><span>₹{booking.convenience_fee:.2f}</span></div>
  <div class="row"><span>GST</span><span>₹{booking.gst_amount:.2f}</span></div>
  <div class="row"><span>Discount</span><span>- ₹{booking.discount_amount:.2f}</span></div>
  <div class="row total"><span>Total Paid</span><span>₹{booking.total_amount:.2f}</span></div>
  <div class="muted" style="margin-top:12px;">Payment: {esc_pay_status} ({esc_pay_method}) · Email: {esc_email}</div>
  <button class="noprint" onclick="window.print()" style="margin-top:18px;padding:10px 18px;background:#0f766e;color:#fff;border:none;border-radius:8px;cursor:pointer;font-weight:700;">Print / Save PDF</button>
</div></body></html>"""
    return HTMLResponse(
        content=html,
        headers={"Content-Disposition": f'inline; filename="receipt_{booking.reference}.html"'},
    )


@router.post("/{booking_id}/reschedule", response_model=BookingResponse)
def reschedule_booking(
    booking_id: str,
    payload: BookingRescheduleRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Reschedule a Confirmed booking to another active show of the SAME movie & theater
    obeying the theater's reschedule policy. Atomically releases old seats and books new seats.
    """
    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items), joinedload(Booking.payment))
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .with_for_update(of=Booking)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if booking.status != BookingStatus.confirmed:
        raise HTTPException(status_code=409, detail="Only Confirmed bookings can be rescheduled.")
    if not booking.items:
        raise HTTPException(status_code=409, detail="Booking has no seat items to reschedule.")

    old_show = (
        db.query(Show)
        .options(joinedload(Show.screen))
        .filter(Show.id == booking.items[0].show_id)
        .first()
    )
    theater_id = (old_show.screen.theater_id if old_show and old_show.screen else None) or booking.theater_id
    policy = get_theater_policy_dict(db, theater_id)
    if not policy.get("reschedule_enabled", True):
        raise HTTPException(status_code=403, detail="This theater does not allow online rescheduling.")

    if old_show:
        cutoff_hrs = int(policy.get("reschedule_cutoff_hours", 4))
        cutoff = _ensure_utc(old_show.show_datetime) - timedelta(hours=cutoff_hrs)
        if datetime.now(timezone.utc) > cutoff:
            raise HTTPException(
                status_code=409,
                detail=f"Reschedule window has closed. Must reschedule at least {cutoff_hrs} hours before the show.",
            )

    new_show = (
        db.query(Show)
        .options(joinedload(Show.screen))
        .filter(Show.id == payload.new_show_id, Show.is_active == True)
        .first()
    )
    if not new_show or getattr(new_show, "show_status", "Active") in ("Cancelled", "Completed"):
        raise HTTPException(status_code=404, detail="Target show not found or unavailable.")
    if old_show and new_show.screen.theater_id != old_show.screen.theater_id:
        raise HTTPException(status_code=409, detail="Bookings can only be rescheduled within the same theater.")
    if old_show and new_show.movie_id != old_show.movie_id:
        raise HTTPException(status_code=409, detail="Bookings can only be rescheduled for the same movie.")
    now_resched = datetime.now(timezone.utc)
    if _ensure_utc(new_show.show_datetime) <= now_resched:
        raise HTTPException(status_code=422, detail="Target show must be in the future.")
    if getattr(new_show, "booking_open_at", None) and now_resched < _ensure_utc(new_show.booking_open_at):
        raise HTTPException(status_code=409, detail="Booking has not opened yet for the target show.")
    if getattr(new_show, "booking_close_at", None) and now_resched > _ensure_utc(new_show.booking_close_at):
        raise HTTPException(status_code=409, detail="Booking window has closed for the target show.")

    new_seat_ids = sorted(set(payload.new_seat_ids))
    if len(new_seat_ids) != len(booking.items):
        raise HTTPException(
            status_code=422,
            detail=f"Please select exactly {len(booking.items)} seat(s) to match your original booking.",
        )

    new_show_seats = (
        db.execute(
            select(ShowSeat)
            .where(ShowSeat.show_id == new_show.id, ShowSeat.seat_id.in_(new_seat_ids))
            .order_by(ShowSeat.seat_id)
            .with_for_update(of=ShowSeat)
        )
        .scalars()
        .all()
    )
    if len(new_show_seats) != len(new_seat_ids):
        raise HTTPException(status_code=400, detail="One or more target seats are invalid.")
    seat_map = {s.id: s for s in db.query(Seat).filter(Seat.id.in_(new_seat_ids)).all()}
    taken = [seat_map[ss.seat_id].seat_label for ss in new_show_seats if ss.status != ShowSeatStatus.available]
    if taken:
        raise HTTPException(status_code=409, detail=f"Target seats are not available: {', '.join(taken)}")

    # Guard against stealing seats currently locked in Redis by another checkout
    try:
        active_locks = seat_lock_service.get_locked_seat_labels(new_show.id)
    except seat_lock_service.RedisUnavailableError:
        active_locks = {}
    locked_by_others = [
        seat_map[ss.seat_id].seat_label
        for ss in new_show_seats
        if active_locks.get(seat_map[ss.seat_id].seat_label) not in (None, current_user.id)
    ]
    if locked_by_others:
        raise HTTPException(
            status_code=409,
            detail=f"Target seats are currently held by another customer: {', '.join(locked_by_others)}",
        )

    # Compute effective target price (including weekend multiplier) and block unpaid tier upgrades
    ist_new_dt = _ensure_utc(new_show.show_datetime).astimezone(ZoneInfo("Asia/Kolkata"))
    new_wk_mult = float(getattr(new_show, "weekend_multiplier", 1.0) or 1.0) if ist_new_dt.weekday() in (5, 6) else 1.0
    new_ticket_total = round(sum(round(ss.price * new_wk_mult, 2) for ss in new_show_seats), 2)
    old_ticket_total = round(float(booking.ticket_amount or 0.0), 2)
    if new_ticket_total > old_ticket_total + 0.01:
        diff = round(new_ticket_total - old_ticket_total, 2)
        raise HTTPException(
            status_code=409,
            detail=(
                f"Cannot reschedule to higher-priced seats/show (+₹{diff:.2f}) without additional payment. "
                "Please choose equal-priced seats or cancel and rebook."
            ),
        )

    # Release old seats
    if old_show:
        old_seat_ids = [i.seat_id for i in booking.items]
        db.query(ShowSeat).filter(
            ShowSeat.show_id == old_show.id,
            ShowSeat.seat_id.in_(old_seat_ids),
            ShowSeat.booked_by_booking_id == booking.id,
        ).update({ShowSeat.status: ShowSeatStatus.available, ShowSeat.booked_by_booking_id: None}, synchronize_session=False)

    # Replace booking items & book new seats with effective prices
    db.query(BookingItem).filter(BookingItem.booking_id == booking.id).delete(synchronize_session=False)
    for ss in new_show_seats:
        seat = seat_map[ss.seat_id]
        eff_price = round(ss.price * new_wk_mult, 2)
        ss.status = ShowSeatStatus.booked
        ss.booked_by_booking_id = booking.id
        db.add(BookingItem(
            booking_id=booking.id,
            show_id=new_show.id,
            seat_id=seat.id,
            seat_label=seat.seat_label,
            seat_type=seat.seat_type.value,
            price=eff_price,
        ))

    notify_user(
        db,
        user_id=booking.user_id,
        theater_id=theater_id,
        category="booking",
        title=f"Booking Rescheduled ({booking.reference})",
        message=f"Moved to Screen {new_show.screen.screen_number} · Seats {', '.join(seat_map[s].seat_label for s in new_seat_ids)}.",
        link="/my-bookings",
    )
    record_activity(
        db,
        actor=current_user,
        action="booking.rescheduled",
        entity_type="booking",
        entity_id=booking.id,
        summary=f"Rescheduled booking {booking.reference} from show {old_show.id if old_show else '?'} to {new_show.id}",
        theater_id=theater_id,
    )
    db.commit()
    db.refresh(booking)
    return _booking_to_response(booking, db)


@router.get("/{booking_id}", response_model=BookingResponse)
def get_booking(
    booking_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = (
        db.query(Booking)
        .filter(Booking.id == booking_id)
        .options(
            joinedload(Booking.items),
            joinedload(Booking.refund_requests),
            joinedload(Booking.payment),
            joinedload(Booking.user),
        )
    )
    if current_user.role == UserRole.customer:
        q = q.filter(Booking.user_id == current_user.id)
    booking = q.first()
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, booking.theater_id)
    return _booking_to_response(booking, db)


@router.post("/{booking_id}/cancel", response_model=BookingResponse)
def cancel_booking(
    booking_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Cancel a Pending or Confirmed booking within the 2-hour cutoff window.
    Resets seats to Available and creates a Pending RefundRequest for paid bookings.
    """
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id, Booking.user_id == current_user.id)
        .options(
            joinedload(Booking.items),
            joinedload(Booking.payment),
            joinedload(Booking.refund_requests),
        )
        .with_for_update(of=Booking)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    if booking.status not in (BookingStatus.pending, BookingStatus.confirmed):
        raise HTTPException(status_code=409, detail=f"Cannot cancel a booking with status '{booking.status.value}'.")

    if booking.items:
        show = db.query(Show).options(joinedload(Show.screen)).filter(Show.id == booking.items[0].show_id).first()
        theater_id_for_policy = (show.screen.theater_id if show and show.screen else None) or booking.theater_id
        policy = get_theater_policy_dict(db, theater_id_for_policy)
        if not policy.get("cancellation_enabled", True):
            raise HTTPException(
                status_code=403,
                detail="This theater does not allow online booking cancellations.",
            )
        if show:
            cutoff_hrs = int(policy.get("cancellation_cutoff_hours", show.cancellation_cutoff_hours or 2))
            cutoff = _ensure_utc(show.show_datetime) - timedelta(hours=cutoff_hrs)
            if datetime.now(timezone.utc) > cutoff:
                raise HTTPException(
                    status_code=409,
                    detail=f"Cancellation window has closed. Cancellations must be made at least {cutoff_hrs} hours before the show.",
                )
    else:
        policy = get_theater_policy_dict(db, booking.theater_id)

    seat_ids = [item.seat_id for item in booking.items]
    show_id = booking.items[0].show_id if booking.items else None
    if show_id and seat_ids:
        active_locks = seat_lock_service.get_locked_seat_labels(show_id)
        seat_labels = {item.seat_id: item.seat_label for item in booking.items}
        show_seats = db.query(ShowSeat).filter(
            ShowSeat.show_id == show_id,
            ShowSeat.seat_id.in_(seat_ids),
        ).all()
        for ss in show_seats:
            holder = active_locks.get(seat_labels.get(ss.seat_id, ""))
            if (
                ss.booked_by_booking_id == booking.id
                or (ss.status in (ShowSeatStatus.locked_temporary, ShowSeatStatus.booking_pending) and holder in (None, current_user.id))
            ):
                ss.status = ShowSeatStatus.available
                ss.booked_by_booking_id = None

    booking.status = BookingStatus.cancelled
    booking.cancelled_at = datetime.now(timezone.utc)
    if booking.discount_code_id:
        dc = db.query(DiscountCode).filter(DiscountCode.id == booking.discount_code_id).first()
        if dc and dc.times_used > 0:
            dc.times_used -= 1

    if booking.payment and booking.payment.status == PaymentStatus.success and not booking.refund_requests:
        refund_pct = float(policy.get("refund_percent_before_cutoff", 100.0)) / 100.0
        base_refundable = max(0.0, float(booking.ticket_amount) - float(booking.discount_amount))
        refund_amount = round(base_refundable * max(0.0, min(1.0, refund_pct)), 2)
        db.add(RefundRequest(
            id=str(uuid.uuid4()),
            booking_id=booking.id,
            amount=refund_amount,
            status=RefundStatus.pending,
            reason=f"Customer cancellation ({int(refund_pct * 100)}% per theater policy)",
        ))

    notify_user(
        db,
        user_id=booking.user_id,
        theater_id=booking.theater_id,
        category="booking",
        title=f"Booking Cancelled ({booking.reference})",
        message=f"Booking {booking.reference} was cancelled. Any eligible refund has been queued for review.",
        link="/my-bookings",
    )
    record_activity(
        db,
        actor=current_user,
        action="booking.customer_cancelled",
        entity_type="booking",
        entity_id=booking.id,
        summary=f"Customer cancelled booking {booking.reference}",
        theater_id=booking.theater_id,
    )

    db.commit()
    db.refresh(booking)

    if booking.items:
        try:
            seat_lock_service.release_seat_locks(
                booking.items[0].show_id,
                [item.seat_label for item in booking.items],
                owner_id=current_user.id,
            )
        except seat_lock_service.RedisUnavailableError:
            pass

    return _booking_to_response(booking, db)


# ── Staff & Admin Booking / Payment Management ───────────────────────────────


@staff_admin_router.get("/admin/bookings", response_model=List[BookingResponse])
def list_all_bookings_for_staff_or_admin(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
    payment_status: Optional[str] = Query(None),
    booking_source: Optional[str] = Query(None),
    theater_id: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    date_from: Optional[str] = Query(None),
    date_to: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_staff: User = Depends(require_booking_staff),
    db: Session = Depends(get_db),
):
    """Super Admin / Theater Admin / Manager / Booking Staff: tenant-isolated booking management."""
    scoped_theater_id = get_scoped_theater_id(current_staff, theater_id)
    q = (
        db.query(Booking)
        .outerjoin(User, User.id == Booking.user_id)
        .outerjoin(Payment, Payment.booking_id == Booking.id)
        .options(
            joinedload(Booking.items),
            joinedload(Booking.refund_requests),
            joinedload(Booking.payment),
            joinedload(Booking.user),
        )
        .order_by(Booking.created_at.desc())
    )
    if scoped_theater_id:
        q = q.filter(Booking.theater_id == scoped_theater_id)
    if booking_source in ("online", "counter"):
        q = q.filter(Booking.booking_source == booking_source)
    if date_from:
        try:
            df = datetime.fromisoformat(date_from)
            q = q.filter(Booking.created_at >= (df if df.tzinfo else df.replace(tzinfo=timezone.utc)))
        except ValueError:
            pass
    if date_to:
        try:
            dt = datetime.fromisoformat(date_to)
            if len(date_to) == 10:
                dt = dt + timedelta(days=1)
            q = q.filter(Booking.created_at < (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)))
        except ValueError:
            pass
    if status_filter:
        try:
            validated_bs = BookingStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid booking status '{status_filter}'.") from exc
        q = q.filter(Booking.status == validated_bs)
    if payment_status:
        try:
            validated_ps = PaymentStatus(payment_status)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid payment status '{payment_status}'.") from exc
        q = q.filter(Payment.status == validated_ps)
    if search and search.strip():
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Booking.reference.ilike(term),
                Booking.contact_email.ilike(term),
                Booking.contact_mobile.ilike(term),
                User.full_name.ilike(term),
                User.email.ilike(term),
            )
        )
    bookings = paginate_query(q, page=page, page_size=page_size, response=response)
    return [_booking_to_response(b, db) for b in bookings]


@staff_admin_router.post("/admin/bookings/{booking_id}/cancel", response_model=BookingResponse)
def admin_cancel_booking(
    booking_id: str,
    current_admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Administrator override: cancel a booking regardless of show cutoff, release seats, and queue refund if paid."""
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id)
        .options(
            joinedload(Booking.items),
            joinedload(Booking.payment),
            joinedload(Booking.refund_requests),
            joinedload(Booking.user),
        )
        .with_for_update(of=Booking)
        .first()
    )
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found.")
    assert_theater_access(current_admin, booking.theater_id)
    if booking.status not in (BookingStatus.pending, BookingStatus.confirmed):
        raise HTTPException(status_code=409, detail=f"Cannot cancel booking in '{booking.status.value}' state.")

    seat_ids = [item.seat_id for item in booking.items]
    show_id = booking.items[0].show_id if booking.items else None
    if show_id and seat_ids:
        active_locks = seat_lock_service.get_locked_seat_labels(show_id)
        seat_labels = {item.seat_id: item.seat_label for item in booking.items}
        show_seats = db.query(ShowSeat).filter(
            ShowSeat.show_id == show_id,
            ShowSeat.seat_id.in_(seat_ids),
        ).all()
        for ss in show_seats:
            holder = active_locks.get(seat_labels.get(ss.seat_id, ""))
            if (
                ss.booked_by_booking_id == booking.id
                or (ss.status in (ShowSeatStatus.locked_temporary, ShowSeatStatus.booking_pending) and holder in (None, booking.user_id))
            ):
                ss.status = ShowSeatStatus.available
                ss.booked_by_booking_id = None

    booking.status = BookingStatus.cancelled
    booking.cancelled_at = datetime.now(timezone.utc)
    if booking.discount_code_id:
        dc = db.query(DiscountCode).filter(DiscountCode.id == booking.discount_code_id).first()
        if dc and dc.times_used > 0:
            dc.times_used -= 1

    if booking.payment and booking.payment.status == PaymentStatus.success and not booking.refund_requests:
        refund_amount = max(0.0, round(booking.ticket_amount - booking.discount_amount, 2))
        db.add(RefundRequest(
            id=str(uuid.uuid4()),
            booking_id=booking.id,
            amount=refund_amount,
            status=RefundStatus.pending,
            reason="Administrator cancellation",
        ))

    record_activity(
        db,
        actor=current_admin,
        action="booking.admin_cancelled",
        entity_type="booking",
        entity_id=booking.id,
        summary=f"Admin cancelled booking {booking.reference}",
    )
    db.commit()
    db.refresh(booking)

    if booking.items and booking.user_id:
        try:
            seat_lock_service.release_seat_locks(
                booking.items[0].show_id,
                [item.seat_label for item in booking.items],
                owner_id=booking.user_id,
            )
        except seat_lock_service.RedisUnavailableError:
            pass
    return _booking_to_response(booking, db)


@staff_admin_router.post("/admin/bookings/counter", response_model=BookingResponse, status_code=201)
def create_counter_booking(
    payload: CounterBookingCreateRequest,
    current_staff: User = Depends(require_booking_staff),
    db: Session = Depends(get_db),
):
    """
    Offline box-office counter sale: atomically locks and books ShowSeats immediately
    so online customers see those seats as Booked in real time. Strictly theater-isolated.
    """
    show = (
        db.query(Show)
        .options(
            joinedload(Show.screen).joinedload(Screen.theater),
            joinedload(Show.movie),
        )
        .filter(Show.id == payload.show_id, Show.is_active == True)
        .first()
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found or inactive.")
    if getattr(show, "show_status", "Active") in ("Cancelled", "Completed"):
        raise HTTPException(status_code=409, detail=f"Cannot sell tickets: show is '{show.show_status}'.")
    show_theater_id = show.screen.theater_id if show.screen else None
    assert_theater_access(current_staff, show_theater_id)

    now_utc = datetime.now(timezone.utc)
    if _ensure_utc(show.show_datetime) <= now_utc:
        raise HTTPException(status_code=409, detail="Cannot sell tickets for a show that has already started.")
    if getattr(show, "booking_open_at", None) and now_utc < _ensure_utc(show.booking_open_at):
        raise HTTPException(status_code=409, detail="Ticket sales have not opened for this show yet.")
    if getattr(show, "booking_close_at", None) and now_utc > _ensure_utc(show.booking_close_at):
        raise HTTPException(status_code=409, detail="Ticket sales have closed for this show.")

    seat_ids = sorted(set(payload.seat_ids))
    show_seats = (
        db.execute(
            select(ShowSeat)
            .where(ShowSeat.show_id == show.id, ShowSeat.seat_id.in_(seat_ids))
            .order_by(ShowSeat.seat_id)
            .with_for_update(of=ShowSeat)
        )
        .scalars()
        .all()
    )
    if len(show_seats) != len(seat_ids):
        raise HTTPException(status_code=400, detail="One or more seat IDs are invalid for this show.")

    seat_map = {s.id: s for s in db.query(Seat).filter(Seat.id.in_(seat_ids)).all()}
    unavailable = [
        seat_map[ss.seat_id].seat_label
        for ss in show_seats
        if ss.status != ShowSeatStatus.available
    ]
    if unavailable:
        raise HTTPException(
            status_code=409,
            detail=f"Seats are already booked, locked, or blocked: {', '.join(unavailable)}",
        )
    # Also verify no active Redis hold exists before committing counter sale
    try:
        active_locks = seat_lock_service.get_locked_seat_labels(show.id)
    except seat_lock_service.RedisUnavailableError:
        active_locks = {}
    redis_held = [
        seat_map[ss.seat_id].seat_label
        for ss in show_seats
        if active_locks.get(seat_map[ss.seat_id].seat_label) is not None
    ]
    if redis_held:
        raise HTTPException(
            status_code=409,
            detail=f"Seats are temporarily held by online checkout: {', '.join(redis_held)}",
        )

    ist_show_dt = _ensure_utc(show.show_datetime).astimezone(ZoneInfo("Asia/Kolkata"))
    wk_mult = float(getattr(show, "weekend_multiplier", 1.0) or 1.0) if ist_show_dt.weekday() in (5, 6) else 1.0

    ticket_amount = 0.0
    seat_price_map: dict[str, tuple] = {}
    for ss in show_seats:
        seat = seat_map[ss.seat_id]
        eff_price = round(ss.price * wk_mult, 2)
        ticket_amount += eff_price
        seat_price_map[ss.seat_id] = (eff_price, seat.seat_type.value, seat.seat_label)

    discount_code_obj = None
    discount_amount = 0.0
    if payload.discount_code:
        code_str = payload.discount_code.strip().upper()
        dc_q = db.query(DiscountCode).filter(
            DiscountCode.code == code_str,
            DiscountCode.is_active == True,
        )
        if show_theater_id:
            dc_q = dc_q.filter(or_(DiscountCode.theater_id == show_theater_id, DiscountCode.theater_id.is_(None)))
        discount_code_obj = dc_q.with_for_update().first()
        if not discount_code_obj:
            raise HTTPException(status_code=400, detail="Invalid or inactive discount code.")
        if discount_code_obj.valid_from and now_utc < _ensure_utc(discount_code_obj.valid_from):
            raise HTTPException(status_code=400, detail="Discount code is not yet active.")
        if discount_code_obj.valid_until and now_utc > _ensure_utc(discount_code_obj.valid_until):
            raise HTTPException(status_code=400, detail="Discount code has expired.")
        if discount_code_obj.usage_limit is not None and discount_code_obj.times_used >= discount_code_obj.usage_limit:
            raise HTTPException(status_code=400, detail="Discount code usage limit reached.")
        if discount_code_obj.min_booking_amount and ticket_amount < discount_code_obj.min_booking_amount:
            raise HTTPException(
                status_code=400,
                detail=f"Minimum booking amount ₹{discount_code_obj.min_booking_amount:.2f} required for this code.",
            )
        if discount_code_obj.discount_percent:
            discount_amount = round(ticket_amount * (discount_code_obj.discount_percent / 100.0), 2)
            if discount_code_obj.max_discount is not None:
                discount_amount = min(discount_amount, discount_code_obj.max_discount)
        elif discount_code_obj.discount_amount:
            discount_amount = min(discount_code_obj.discount_amount, ticket_amount)
        discount_code_obj.times_used += 1

    # No online convenience fee for walk-in counter sales
    total_amount = round(max(0.0, ticket_amount - discount_amount), 2)
    booking_id = str(uuid.uuid4())
    reference = _generate_booking_reference(now_utc)
    qr_token = _generate_qr_token()

    booking = Booking(
        id=booking_id,
        reference=reference,
        user_id=current_staff.id,
        theater_id=show_theater_id,
        booking_source="counter",
        qr_token=qr_token,
        status=BookingStatus.confirmed,
        ticket_amount=ticket_amount,
        convenience_fee=0.0,
        gst_amount=0.0,
        discount_code_id=discount_code_obj.id if discount_code_obj else None,
        discount_amount=discount_amount,
        total_amount=total_amount,
        contact_email=str(payload.contact_email) if payload.contact_email else f"walkin.{reference.lower()}@counter.smarttheater.in",
        contact_mobile=payload.contact_mobile,
        payment_method=payload.payment_method,
    )
    db.add(booking)
    db.flush()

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
    for ss in show_seats:
        ss.status = ShowSeatStatus.booked
        ss.booked_by_booking_id = booking_id

    db.add(Payment(
        booking_id=booking_id,
        amount=total_amount,
        status=PaymentStatus.success,
        razorpay_order_id=f"counter_{uuid.uuid4().hex[:12]}",
        razorpay_payment_id=f"{payload.payment_method}_{uuid.uuid4().hex[:12]}",
        signature_verified=True,
        is_simulated=False,
        theater_share_amount=total_amount,
        platform_fee_amount=0.0,
        settlement_status="processed",
        settled_at=now_utc,
    ))

    record_activity(
        db,
        actor=current_staff,
        action="booking.counter_created",
        entity_type="booking",
        entity_id=booking_id,
        summary=f"Counter sale {reference} ({len(seat_ids)} seats, ₹{total_amount:.2f}) for {payload.customer_name}",
        details={"booking_source": "counter", "payment_method": payload.payment_method, "seats": [seat_map[s].seat_label for s in seat_ids]},
    )
    db.commit()
    db.refresh(booking)
    return _booking_to_response(booking, db)


@staff_admin_router.post("/admin/tickets/validate-qr", response_model=QRValidateResponse)
def validate_qr_ticket(
    payload: QRValidateRequest,
    current_staff: User = Depends(require_ticket_validator),
    db: Session = Depends(get_db),
):
    """Validate and optionally check in a digital ticket by QR payload, qr_token, or booking reference."""
    raw = payload.token.strip()
    candidate_tokens = {raw}
    if "|" in raw:
        parts = [p.strip() for p in raw.split("|") if p.strip()]
        candidate_tokens.update(parts)

    booking = (
        db.query(Booking)
        .options(joinedload(Booking.items), joinedload(Booking.user))
        .filter(
            or_(
                Booking.qr_token.in_(candidate_tokens),
                Booking.reference.in_(candidate_tokens),
                Booking.id.in_(candidate_tokens),
            )
        )
        .with_for_update(of=Booking)
        .first()
    )
    if not booking:
        return QRValidateResponse(valid=False, message="No ticket found matching that QR code or booking reference.")

    assert_theater_access(current_staff, booking.theater_id)
    resp = _booking_to_response(booking, db)
    seat_labels = [item.seat_label for item in booking.items]

    if booking.status != BookingStatus.confirmed:
        return QRValidateResponse(
            valid=False,
            message=f"Ticket is not valid for entry (status: {booking.status.value}).",
            booking_id=booking.id,
            reference=booking.reference,
            qr_token=booking.qr_token,
            booking_source=booking.booking_source,
            status=booking.status.value,
            movie_title=resp.movie_title,
            theater_name=resp.theater_name,
            screen_number=resp.screen_number,
            show_datetime=resp.show_datetime,
            seats=seat_labels,
            total_amount=booking.total_amount,
            customer_name=resp.customer_name,
            checked_in_at=booking.checked_in_at,
        )

    if booking.checked_in_at is not None:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "TICKET_ALREADY_USED",
                "message": f"Duplicate entry blocked: ticket {booking.reference} was already scanned at {booking.checked_in_at.isoformat()}.",
                "reference": booking.reference,
                "checked_in_at": booking.checked_in_at.isoformat(),
                "seats": seat_labels,
            },
        )

    if payload.check_in:
        booking.checked_in_at = datetime.now(timezone.utc)
        booking.checked_in_by = current_staff.id
        record_activity(
            db,
            actor=current_staff,
            action="ticket.qr_checked_in",
            entity_type="booking",
            entity_id=booking.id,
            summary=f"Validated & checked in ticket {booking.reference} ({', '.join(seat_labels)})",
        )
        db.commit()
        db.refresh(booking)

    return QRValidateResponse(
        valid=True,
        already_used=False,
        message="Ticket verified and checked in!" if payload.check_in else "Ticket is valid and unused.",
        booking_id=booking.id,
        reference=booking.reference,
        qr_token=booking.qr_token,
        booking_source=booking.booking_source,
        status=booking.status.value,
        movie_title=resp.movie_title,
        theater_name=resp.theater_name,
        screen_number=resp.screen_number,
        show_datetime=resp.show_datetime,
        seats=seat_labels,
        total_amount=booking.total_amount,
        customer_name=resp.customer_name,
        checked_in_at=booking.checked_in_at,
    )


@staff_admin_router.get("/admin/payments", response_model=List[AdminPaymentResponse])
def list_all_payments_for_staff_or_admin(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
    theater_id: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_staff: User = Depends(require_booking_staff),
    db: Session = Depends(get_db),
):
    """Super Admin / Theater Admin / Manager / Staff: tenant-isolated payment records."""
    scoped_theater_id = get_scoped_theater_id(current_staff, theater_id)
    q = (
        db.query(Payment)
        .join(Booking, Booking.id == Payment.booking_id)
        .outerjoin(User, User.id == Booking.user_id)
        .options(
            joinedload(Payment.booking).joinedload(Booking.user),
            joinedload(Payment.booking).joinedload(Booking.items),
        )
        .order_by(Payment.created_at.desc())
    )
    if scoped_theater_id:
        q = q.filter(Booking.theater_id == scoped_theater_id)
    if status_filter:
        try:
            validated_ps = PaymentStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid payment status '{status_filter}'.") from exc
        q = q.filter(Payment.status == validated_ps)
    if search and search.strip():
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Payment.razorpay_order_id.ilike(term),
                Payment.razorpay_payment_id.ilike(term),
                Booking.reference.ilike(term),
                Booking.contact_email.ilike(term),
                User.full_name.ilike(term),
            )
        )
    payments = paginate_query(q, page=page, page_size=page_size, response=response)
    results = []
    for p in payments:
        bk = p.booking
        movie_title = None
        if bk and bk.items:
            sh = db.query(Show).options(joinedload(Show.movie)).filter(Show.id == bk.items[0].show_id).first()
            if sh and sh.movie:
                movie_title = sh.movie.title
        usr = bk.user if bk else None
        results.append(
            AdminPaymentResponse(
                id=p.id,
                booking_id=p.booking_id,
                booking_reference=bk.reference if bk else None,
                booking_status=bk.status.value if bk and hasattr(bk.status, "value") else (str(bk.status) if bk else None),
                customer_id=bk.user_id if bk else None,
                customer_name=usr.full_name if usr else None,
                customer_email=usr.email if usr else (bk.contact_email if bk else None),
                movie_title=movie_title,
                amount=p.amount,
                currency=p.currency,
                status=p.status.value if hasattr(p.status, "value") else str(p.status),
                payment_method=bk.payment_method if bk else None,
                razorpay_order_id=p.razorpay_order_id,
                razorpay_payment_id=p.razorpay_payment_id,
                signature_verified=bool(p.signature_verified),
                is_simulated=bool(p.is_simulated),
                failure_reason=p.failure_reason,
                created_at=p.created_at,
                updated_at=p.updated_at,
            )
        )
    return results
