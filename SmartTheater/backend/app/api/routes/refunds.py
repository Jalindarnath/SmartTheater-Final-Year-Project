"""Support Staff & Administrator refund request approval/rejection routes."""

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import (
    assert_theater_access,
    get_current_user,
    get_scoped_theater_id,
    is_theater_scoped,
    require_staff,
)
from app.db.session import get_db
from app.models.booking import Booking, PaymentStatus, RefundRequest, RefundStatus
from app.models.user import User
from app.schemas import RefundDecisionRequest, RefundRequestResponse
from app.services import email_service, payment_service
from app.services.activity_service import record_activity
from app.services.notification_service import notify_user
from app.utils.pagination import paginate_query

router = APIRouter(prefix="/refund-requests", tags=["Refunds"])


def _refund_to_response(r: RefundRequest) -> RefundRequestResponse:
    bk = r.booking
    usr = bk.user if bk else None
    pay = bk.payment if bk else None
    return RefundRequestResponse(
        id=r.id,
        booking_id=r.booking_id,
        booking_reference=bk.reference if bk else None,
        customer_name=usr.full_name if usr else None,
        customer_email=usr.email if usr else (bk.contact_email if bk else None),
        payment_status=(
            pay.status.value if pay and hasattr(pay.status, "value") else (str(pay.status) if pay else None)
        ),
        razorpay_payment_id=pay.razorpay_payment_id if pay else None,
        amount=r.amount,
        status=r.status.value if hasattr(r.status, "value") else str(r.status),
        approved_by=r.approved_by,
        reason=r.reason,
        flagged_for_review=bool(r.flagged_for_review),
        razorpay_refund_id=r.razorpay_refund_id,
        reviewed_at=r.reviewed_at,
        created_at=r.created_at,
    )


@router.get("", response_model=List[RefundRequestResponse])
def list_refund_requests(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_staff: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Support Staff / Theater Operator / Super Admin: tenant-isolated refund queue."""
    q = (
        db.query(RefundRequest)
        .join(Booking, Booking.id == RefundRequest.booking_id)
        .options(
            joinedload(RefundRequest.booking).joinedload(Booking.user),
            joinedload(RefundRequest.booking).joinedload(Booking.payment),
        )
        .order_by(RefundRequest.created_at.desc())
    )
    if is_theater_scoped(current_staff):
        scoped_tid = get_scoped_theater_id(current_staff)
        q = q.filter(Booking.theater_id == scoped_tid)
    if status_filter:
        try:
            validated_status = RefundStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid refund status '{status_filter}'. Allowed: {[s.value for s in RefundStatus]}",
            ) from exc
        q = q.filter(RefundRequest.status == validated_status)
    rows = paginate_query(q, page=page, page_size=page_size, response=response)
    return [_refund_to_response(r) for r in rows]


@router.get("/mine", response_model=List[RefundRequestResponse])
def list_my_refund_requests(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Customer: list refund requests belonging to the authenticated user's bookings."""
    q = (
        db.query(RefundRequest)
        .join(Booking, Booking.id == RefundRequest.booking_id)
        .filter(Booking.user_id == current_user.id)
        .options(
            joinedload(RefundRequest.booking).joinedload(Booking.user),
            joinedload(RefundRequest.booking).joinedload(Booking.payment),
        )
        .order_by(RefundRequest.created_at.desc())
    )
    if status_filter:
        try:
            validated_status = RefundStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid refund status '{status_filter}'. Allowed: {[s.value for s in RefundStatus]}",
            ) from exc
        q = q.filter(RefundRequest.status == validated_status)
    rows = paginate_query(q, page=page, page_size=page_size, response=response)
    return [_refund_to_response(r) for r in rows]


@router.patch("/{refund_id}", response_model=RefundRequestResponse)
def review_refund_request(
    refund_id: str,
    payload: RefundDecisionRequest,
    current_staff: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Support Staff / Administrator: approve or reject a Pending refund request."""
    refund_req = (
        db.query(RefundRequest)
        .options(
            joinedload(RefundRequest.booking).joinedload(Booking.payment),
            joinedload(RefundRequest.booking).joinedload(Booking.user),
        )
        .filter(RefundRequest.id == refund_id)
        .with_for_update(of=RefundRequest)
        .first()
    )
    if not refund_req:
        raise HTTPException(status_code=404, detail="Refund request not found.")
    if is_theater_scoped(current_staff):
        assert_theater_access(current_staff, refund_req.booking.theater_id if refund_req.booking else None)
    if refund_req.status != RefundStatus.pending:
        raise HTTPException(
            status_code=409,
            detail=f"Refund request is already in '{refund_req.status.value}' state.",
        )

    now = datetime.now(timezone.utc)
    refund_req.approved_by = current_staff.id
    refund_req.reviewed_at = now
    if payload.note:
        refund_req.reason = f"{refund_req.reason or ''} | Review note: {payload.note}".strip(" |")

    booking = refund_req.booking
    pending_email: Optional[tuple[str, str, str]] = None
    if payload.action == "approve":
        payment = booking.payment if booking else None
        gw_payment_id = payment.razorpay_payment_id if payment and payment.razorpay_payment_id else None
        if not gw_payment_id:
            if payment_service._using_mock():
                gw_payment_id = f"pay_mock_{refund_req.id[:8]}"
            else:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot issue live refund: payment gateway ID is missing.",
                )
        has_route_transfer = bool(payment and getattr(payment, "transfer_id", None))
        try:
            gw_refund = payment_service.issue_refund(
                razorpay_payment_id=gw_payment_id,
                amount_inr=refund_req.amount,
                reverse_all_transfers=has_route_transfer,
            )
        except payment_service.PaymentProviderError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        refund_req.status = RefundStatus.approved
        refund_req.razorpay_refund_id = gw_refund.get("id")
        if payment:
            payment.status = PaymentStatus.refunded
            if has_route_transfer:
                payment.settlement_status = "reversed"
        if booking:
            pending_email = (
                booking.contact_email,
                f"SmartTheater Refund Approved — {booking.reference}",
                f"Your refund of ₹{refund_req.amount:.2f} for {booking.reference} has been approved.",
            )
    else:
        refund_req.status = RefundStatus.rejected
        if booking:
            pending_email = (
                booking.contact_email,
                f"SmartTheater Refund Update — {booking.reference}",
                f"Your refund request for {booking.reference} was rejected. Reason: {refund_req.reason}",
            )

    record_activity(
        db,
        actor=current_staff,
        action=f"refund.{payload.action}d",
        entity_type="refund_request",
        entity_id=refund_req.id,
        summary=f"{payload.action.title()}d refund of ₹{refund_req.amount:.2f} for {booking.reference if booking else refund_req.booking_id}",
        details={"booking_id": refund_req.booking_id, "amount": refund_req.amount, "note": payload.note},
        theater_id=booking.theater_id if booking else None,
    )
    if booking and booking.user_id:
        notify_user(
            db,
            user_id=booking.user_id,
            theater_id=booking.theater_id,
            category="refund",
            title=f"Refund {payload.action.title()}d ({booking.reference})",
            message=(
                f"Your refund request of ₹{refund_req.amount:.2f} for {booking.reference} has been {payload.action}d."
            ),
            link="/my-bookings",
        )
    db.commit()
    db.refresh(refund_req)

    if pending_email:
        try:
            email_service.send_email(
                to_email=pending_email[0],
                subject=pending_email[1],
                body=pending_email[2],
            )
        except Exception:
            pass
    return _refund_to_response(refund_req)
