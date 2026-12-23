"""Payment verification and Razorpay webhook routes."""

import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_user
from app.api.routes.bookings import finalize_verified_payment
from app.core.config import settings
from app.db.session import get_db
from app.models.booking import Booking, BookingStatus, Payment, PaymentStatus
from app.models.theater import ShowSeat, ShowSeatStatus
from app.models.user import User
from app.schemas import PaymentVerifyRequest
from app.services import payment_service, seat_lock_service
from app.utils.rate_limit import rate_limit_dependency

router = APIRouter(prefix="/payments", tags=["Payments"])


@router.post(
    "/verify",
    dependencies=[Depends(rate_limit_dependency("payment_verify", lambda: settings.RATELIMIT_PAYMENT_PER_MIN, 60))],
)
def verify_payment(
    payload: PaymentVerifyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Verify Razorpay HMAC-SHA256 payment signature and finalize booking."""
    payment = db.query(Payment).filter(Payment.razorpay_order_id == payload.razorpay_order_id).first()
    if not payment:
        raise HTTPException(status_code=404, detail="Payment order not found.")
    booking = db.query(Booking).filter(Booking.id == payment.booking_id).first()
    if not booking or booking.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Booking not found.")

    if not payment_service.verify_payment_signature(
        payload.razorpay_order_id,
        payload.razorpay_payment_id,
        payload.razorpay_signature,
    ):
        raise HTTPException(status_code=400, detail="Invalid Razorpay payment signature.")

    booking, already_processed, flagged_late_refund = finalize_verified_payment(
        db,
        razorpay_order_id=payload.razorpay_order_id,
        razorpay_payment_id=payload.razorpay_payment_id,
    )
    return {
        "booking_id": booking.id,
        "reference": booking.reference,
        "status": booking.status.value,
        "signature_verified": True,
        "already_processed": already_processed,
        "flagged_for_refund_review": flagged_late_refund,
    }


@router.post("/webhook")
async def payment_webhook(
    request: Request,
    x_razorpay_signature: str = Header(default=""),
    db: Session = Depends(get_db),
):
    """Idempotent Razorpay webhook endpoint verifying X-Razorpay-Signature."""
    raw_body = await request.body()
    try:
        valid = payment_service.verify_webhook_signature(raw_body, x_razorpay_signature)
    except payment_service.PaymentProviderError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not valid:
        raise HTTPException(status_code=400, detail="Invalid webhook signature.")

    try:
        event_data = json.loads(raw_body.decode("utf-8"))
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON payload.") from exc

    event_name = event_data.get("event")
    payment_entity = event_data.get("payload", {}).get("payment", {}).get("entity", {})
    order_id = payment_entity.get("order_id")
    payment_id = payment_entity.get("id")

    if not order_id:
        return {"status": "ignored"}

    if event_name == "payment.captured":
        if not payment_id:
            raise HTTPException(status_code=400, detail="Missing payment id in captured event.")
        booking, already_processed, flagged = finalize_verified_payment(
            db,
            razorpay_order_id=order_id,
            razorpay_payment_id=payment_id,
        )
        return {
            "status": "already_processed" if already_processed else "processed",
            "booking_id": booking.id,
            "booking_status": booking.status.value,
            "flagged_for_refund_review": flagged,
        }

    if event_name == "payment.failed":
        payment = db.query(Payment).filter(Payment.razorpay_order_id == order_id).first()
        if not payment:
            return {"status": "ignored"}
        if payment.status == PaymentStatus.failed:
            return {"status": "already_processed"}
        if payment.status == PaymentStatus.success:
            return {"status": "already_processed"}

        booking = (
            db.query(Booking)
            .options(joinedload(Booking.items))
            .filter(Booking.id == payment.booking_id)
            .first()
        )
        payment.status = PaymentStatus.failed
        payment.failure_reason = payment_entity.get("error_description") or "Payment failed via webhook"
        if booking and booking.status == BookingStatus.pending:
            booking.status = BookingStatus.cancelled
            booking.cancelled_at = datetime.now(timezone.utc)
            if booking.discount_code_id:
                from app.models.booking import DiscountCode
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
                    if ss.booked_by_booking_id == booking.id or holder in (None, booking.user_id):
                        ss.status = ShowSeatStatus.available
                        ss.booked_by_booking_id = None
        db.commit()

        if booking and booking.items:
            try:
                seat_lock_service.release_seat_locks(
                    booking.items[0].show_id,
                    [item.seat_label for item in booking.items],
                    owner_id=booking.user_id,
                )
            except seat_lock_service.RedisUnavailableError:
                pass
        return {"status": "processed", "booking_status": "Cancelled"}

    return {"status": "ignored"}

