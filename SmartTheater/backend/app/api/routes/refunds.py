"""Support Staff & Administrator refund request approval/rejection routes."""

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_user, require_staff
from app.db.session import get_db
from app.models.booking import Booking, PaymentStatus, RefundRequest, RefundStatus
from app.models.user import User
from app.schemas import RefundDecisionRequest, RefundRequestResponse
from app.services import email_service, payment_service
from app.utils.pagination import paginate_query

router = APIRouter(prefix="/refund-requests", tags=["Refunds"])


@router.get("", response_model=List[RefundRequestResponse])
def list_refund_requests(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_staff: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Support Staff / Administrator: list refund requests with optional status filter."""
    q = db.query(RefundRequest).order_by(RefundRequest.created_at.desc())
    if status_filter:
        q = q.filter(RefundRequest.status == status_filter)
    return paginate_query(q, page=page, page_size=page_size, response=response)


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
        .order_by(RefundRequest.created_at.desc())
    )
    if status_filter:
        q = q.filter(RefundRequest.status == status_filter)
    return paginate_query(q, page=page, page_size=page_size, response=response)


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
        .options(joinedload(RefundRequest.booking).joinedload(Booking.payment))
        .filter(RefundRequest.id == refund_id)
        .first()
    )
    if not refund_req:
        raise HTTPException(status_code=404, detail="Refund request not found.")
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
    if payload.action == "approve":
        payment = booking.payment if booking else None
        gw_payment_id = payment.razorpay_payment_id if payment and payment.razorpay_payment_id else "pay_mock_fallback"
        try:
            gw_refund = payment_service.issue_refund(
                razorpay_payment_id=gw_payment_id,
                amount_inr=refund_req.amount,
            )
        except payment_service.PaymentProviderError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        refund_req.status = RefundStatus.approved
        refund_req.razorpay_refund_id = gw_refund.get("id")
        if payment:
            payment.status = PaymentStatus.refunded
        if booking:
            email_service.send_email(
                to_email=booking.contact_email,
                subject=f"SmartTheater Refund Approved — {booking.reference}",
                body=f"Your refund of ₹{refund_req.amount:.2f} for {booking.reference} has been approved.",
            )
    else:
        refund_req.status = RefundStatus.rejected
        if booking:
            email_service.send_email(
                to_email=booking.contact_email,
                subject=f"SmartTheater Refund Update — {booking.reference}",
                body=f"Your refund request for {booking.reference} was rejected. Reason: {refund_req.reason}",
            )

    db.commit()
    db.refresh(refund_req)
    return refund_req

