"""
Support ticket routes: customer submission + support staff management.

Public (customer / optional guest):
  POST /support-tickets          – submit a ticket, triggers ML prediction & logs
  GET  /support-tickets          – view own ticket history
  GET  /support-tickets/{id}     – view ticket detail

Support Staff / Admin only:
  GET  /support-tickets/staff/all – view all tickets (staff queue)
  PATCH /support-tickets/{id}     – update status, category, assignment, response
"""

import uuid
import re
from datetime import datetime, timezone, timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.db.session import get_db
from app.models.user import User, UserRole
from app.models.booking import Booking
from app.models.support_ticket import (
    SupportTicket, TicketTransition, TicketActivity,
    PredictionLog, RuleDecisionLog, FeedbackLog,
    TicketCategory, TicketStatus, TicketPriority, TicketSentiment,
)
from app.schemas import (
    TicketCreateRequest, TicketResponse, TicketListResponse, TicketUpdateRequest,
)
from app.api.dependencies import get_current_user, get_optional_user, require_staff
from app.ml import predict as ml_predict
from app.services.routing_service import determine_routing
<<<<<<< HEAD
from app.services.gemini_service import analyze_ticket_with_gemini
=======
from app.utils.pagination import paginate_query
>>>>>>> ef01bcd8b9d3306d3ede30cb257f0636be9adeae

router = APIRouter(prefix="/support-tickets", tags=["Support Tickets"])

VALID_TRANSITIONS: dict[str, list[str]] = {
    TicketStatus.open.value:        [TicketStatus.in_progress.value, TicketStatus.closed.value],
    TicketStatus.in_progress.value: [TicketStatus.resolved.value, TicketStatus.open.value],
    TicketStatus.resolved.value:    [TicketStatus.closed.value, TicketStatus.open.value],
    TicketStatus.closed.value:      [TicketStatus.open.value],
}


def _generate_ticket_reference(db: Session) -> str:
    """Generate sequential references like ST-1049 by finding the max existing ST-N suffix."""
    refs = db.query(SupportTicket.reference).all()
    max_num = 999
    for (ref,) in refs:
        if ref and ref.startswith("ST-"):
            try:
                num = int(ref.split("-", 1)[1])
                if num > max_num:
                    max_num = num
            except ValueError:
                continue
    return f"ST-{max_num + 1}"


def _mask_pii(text: str) -> str:
    """Mask email addresses, phone numbers, UPI IDs, and card-like digit sequences."""
    masked = re.sub(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[EMAIL]', text)
    masked = re.sub(r'\b[A-Za-z0-9._-]+@[a-zA-Z]{3,}\b', '[UPI_ID]', masked)
    masked = re.sub(r'(\+?\d[\d\s-]{8,}\d)', '[PHONE]', masked)
    return masked


def _extract_entities(text: str, booking_ref: Optional[str]) -> dict:
    """Extract structured entities (amounts, booking references, payment channels)."""
    amounts = re.findall(r'(?:₹|INR|Rs\.?)\s*[\d,]+(?:\.\d{1,2})?', text, flags=re.IGNORECASE)
    refs = re.findall(r'\bST-\d{6}-\d{4}\b|\bTR-\d+\b', text, flags=re.IGNORECASE)
    if booking_ref and booking_ref not in refs:
        refs.append(booking_ref)
    channels = [ch for ch in ("upi", "card", "netbanking", "razorpay", "imax") if ch in text.lower()]
    return {
        "amounts": amounts,
        "references": refs,
        "channels": channels,
    }


def _simple_sentiment(text: str) -> str:
    """Rule-based sentiment detection fallback."""
    text_lower = text.lower()
    negative_kw = [
        "frustrated", "angry", "terrible", "unacceptable", "refund", "charged twice",
        "not working", "failed", "never received", "missing", "wrong", "broken",
        "stuck", "problem", "issue", "error", "cannot", "can't",
    ]
    positive_kw = [
        "thank", "great", "excellent", "love", "amazing", "helpful", "satisfied",
        "perfect", "fantastic", "wonderful",
    ]
    neg_score = sum(1 for kw in negative_kw if kw in text_lower)
    pos_score = sum(1 for kw in positive_kw if kw in text_lower)
    if neg_score > pos_score:
        return TicketSentiment.negative.value
    if pos_score > neg_score:
        return TicketSentiment.positive.value
    return TicketSentiment.neutral.value


def _build_summary(description: str) -> str:
    """Build a brief summary string from the first two sentences."""
    sentences = re.split(r'(?<=[.!?])\s+', description.strip())
    summary = " ".join(sentences[:2])
    if len(summary) > 200:
        summary = summary[:197] + "..."
    return summary


def _ticket_to_full_response(ticket: SupportTicket, db: Session) -> TicketResponse:
    """Convert ORM ticket to TicketResponse, adding staff name."""
    staff_name = None
    if ticket.assigned_staff_id:
        staff = db.query(User).filter(User.id == ticket.assigned_staff_id).first()
        if staff:
            staff_name = staff.full_name

    return TicketResponse(
        id=ticket.id,
        reference=ticket.reference,
        subject=ticket.subject,
        description=ticket.description,
        masked_text=ticket.masked_text,
        booking_id=ticket.booking_id,
        related_booking_ref=ticket.related_booking_ref,
        customer_name=ticket.customer_name,
        customer_email=ticket.customer_email,
        category=ticket.category.value if ticket.category else None,
        confidence=ticket.confidence,
        confirmed_category=ticket.confirmed_category.value if ticket.confirmed_category else None,
        summary=ticket.summary,
        sentiment=ticket.sentiment.value if ticket.sentiment else None,
        entities=ticket.entities,
        model_version=ticket.model_version,
        priority=ticket.priority.value,
        sla_due_at=ticket.sla_due_at,
        assigned_department=ticket.assigned_department,
        escalation_reason=ticket.escalation_reason,
        assigned_staff_id=ticket.assigned_staff_id,
        assigned_staff_name=staff_name,
        is_ai_reviewed=ticket.is_ai_reviewed,
        status=ticket.status.value,
        staff_response=ticket.staff_response,
        resolved_at=ticket.resolved_at,
        created_at=ticket.created_at,
        updated_at=ticket.updated_at,
        transitions=[
            {
                "id": tr.id,
                "from_status": tr.from_status,
                "to_status": tr.to_status,
                "actor": tr.actor,
                "at": tr.at,
                "reason": tr.reason,
            }
            for tr in ticket.transitions
        ],
        activities=[
            {
                "id": a.id,
                "action": a.action,
                "actor_name": a.actor_name,
                "old_value": a.old_value,
                "new_value": a.new_value,
                "note": a.note,
                "created_at": a.created_at,
            }
            for a in ticket.activities
        ],
    )


@router.post("", response_model=TicketResponse, status_code=201)
def submit_ticket(
    payload: TicketCreateRequest,
    current_user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """
    Submit a support ticket. Runs ML category prediction, deterministic routing,
    PII masking, entity extraction, and writes append-only PredictionLog and RuleDecisionLog.
    """
    predicted_category = None
    prediction_confidence = None
    all_scores = None

    try:
        result = ml_predict.predict(payload.description)
        predicted_category = result.category
        prediction_confidence = result.confidence
        all_scores = result.all_scores
    except Exception:
        predicted_category = None
        prediction_confidence = None

    routing = determine_routing(
        category=predicted_category or "Booking",
        description=payload.description,
    )

<<<<<<< HEAD
    # ── Gemini API Sentiment & Summary ────────────────────────
    gemini_result = analyze_ticket_with_gemini(payload.subject, payload.description)
    sentiment = gemini_result.get("sentiment", "Neutral")
    ai_summary = gemini_result.get("summary", "")

    # ── Create ticket ──────────────────────────────────────────
=======
    now = datetime.now(timezone.utc)
    sla_due_at = now + timedelta(hours=routing["sla_hours"])
    sentiment = _simple_sentiment(payload.description)
    summary = _build_summary(payload.description)
    masked_text = _mask_pii(payload.description)
    entities = _extract_entities(payload.description, payload.related_booking_ref)

>>>>>>> ef01bcd8b9d3306d3ede30cb257f0636be9adeae
    customer_name = payload.customer_name
    customer_email = payload.customer_email
    if current_user:
        customer_name = customer_name or current_user.full_name
        customer_email = customer_email or current_user.email

    booking_id = None
    if payload.related_booking_ref:
        linked_booking = db.query(Booking).filter(
            Booking.reference == payload.related_booking_ref
        ).first()
        if linked_booking:
            booking_id = linked_booking.id

    cat_enum = None
    if predicted_category:
        for member in TicketCategory:
            if member.value == predicted_category:
                cat_enum = member
                break

    ticket_id = str(uuid.uuid4())
    reference = _generate_ticket_reference(db)
    model_version = settings.ML_MODEL_VERSION if predicted_category else "rule-fallback"

    ticket = SupportTicket(
        id=ticket_id,
        reference=reference,
        customer_id=current_user.id if current_user else None,
        customer_name=customer_name,
        customer_email=customer_email,
        booking_id=booking_id,
        related_booking_ref=payload.related_booking_ref,
        subject=payload.subject,
        description=payload.description,
        masked_text=masked_text,
        category=cat_enum,
        confidence=prediction_confidence,
        confirmed_category=None,
        summary=summary,
        sentiment=TicketSentiment(sentiment) if sentiment else None,
        entities=entities,
        model_version=model_version,
        priority=TicketPriority(routing["priority"]),
        sla_due_at=sla_due_at,
        assigned_department=routing["department"],
        escalation_reason=routing["escalation_reason"] or None,
        status=TicketStatus.open,
    )
    db.add(ticket)

    db.add(TicketTransition(
        id=str(uuid.uuid4()),
        ticket_id=ticket_id,
        from_status=None,
        to_status=TicketStatus.open.value,
        actor=customer_name or "Customer",
        actor_id=current_user.id if current_user else None,
        at=now,
        reason="Ticket created via support portal",
    ))

    db.add(TicketActivity(
        id=str(uuid.uuid4()),
        ticket_id=ticket_id,
        actor_name="System",
        action="ticket_created",
        new_value=reference,
        note=f"Ticket created. ML category: {predicted_category or 'unknown'}.",
    ))

    db.add(PredictionLog(
        id=str(uuid.uuid4()),
        ticket_id=ticket_id,
        model_version=model_version,
        predicted_category=predicted_category,
        confidence=prediction_confidence,
        all_scores=all_scores,
        masked_text=masked_text,
        created_at=now,
    ))

    db.add(RuleDecisionLog(
        id=str(uuid.uuid4()),
        ticket_id=ticket_id,
        category=predicted_category or "Booking",
        priority=routing["priority"],
        department=routing["department"],
        escalation_reason=routing["escalation_reason"] or None,
        matched_rules=routing["matched_rules"],
        sla_hours=routing["sla_hours"],
        created_at=now,
    ))

    db.commit()
    db.refresh(ticket)
    return _ticket_to_full_response(ticket, db)


@router.get("", response_model=List[TicketListResponse])
def list_my_tickets(
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Customer: list own submitted tickets with activity history."""
    q = (
        db.query(SupportTicket)
        .options(joinedload(SupportTicket.activities))
        .filter(SupportTicket.customer_id == current_user.id)
        .order_by(SupportTicket.created_at.desc())
    )
    return paginate_query(q, page=page, page_size=page_size, response=response)


@router.get("/staff/all", response_model=List[TicketListResponse])
def list_all_tickets(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
    priority_filter: Optional[str] = Query(None, alias="priority"),
    category_filter: Optional[str] = Query(None, alias="category"),
    department_filter: Optional[str] = Query(None, alias="department"),
    search: Optional[str] = Query(None),
    mine_only: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Support Staff / Admin: list all tickets with optional filters, activity history, and pagination."""
    q = db.query(SupportTicket).options(joinedload(SupportTicket.activities))

    if status_filter:
        q = q.filter(SupportTicket.status == status_filter)
    if priority_filter:
        q = q.filter(SupportTicket.priority == priority_filter)
    if category_filter:
        q = q.filter(
            (SupportTicket.confirmed_category == category_filter) |
            (SupportTicket.category == category_filter)
        )
    if department_filter:
        q = q.filter(SupportTicket.assigned_department == department_filter)
    if search:
        q = q.filter(
            SupportTicket.subject.ilike(f"%{search}%") |
            SupportTicket.reference.ilike(f"%{search}%") |
            SupportTicket.customer_name.ilike(f"%{search}%")
        )
    if mine_only:
        q = q.filter(SupportTicket.assigned_staff_id == current_user.id)

    return paginate_query(q.order_by(SupportTicket.created_at.desc()), page=page, page_size=page_size, response=response)


@router.get("/{ticket_id}", response_model=TicketResponse)
def get_ticket(
    ticket_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Get ticket detail. Customers can only see their own tickets; support_staff/admin see all."""
    ticket = (
        db.query(SupportTicket)
        .options(
            joinedload(SupportTicket.activities),
            joinedload(SupportTicket.transitions),
        )
        .filter(SupportTicket.id == ticket_id)
        .first()
    )
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if current_user.role == UserRole.customer and ticket.customer_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied.")
    return _ticket_to_full_response(ticket, db)


@router.patch("/{ticket_id}", response_model=TicketResponse)
def update_ticket(
    ticket_id: str,
    payload: TicketUpdateRequest,
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """
    Support Staff / Admin: update ticket fields.
    Records TicketTransition on status changes and append-only FeedbackLog on category overrides.
    """
    ticket = (
        db.query(SupportTicket)
        .options(
            joinedload(SupportTicket.activities),
            joinedload(SupportTicket.transitions),
        )
        .filter(SupportTicket.id == ticket_id)
        .first()
    )
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found.")

    now = datetime.now(timezone.utc)
    activities = []

    if payload.status and payload.status != ticket.status.value:
        allowed = VALID_TRANSITIONS.get(ticket.status.value, [])
        if payload.status not in allowed:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid transition: {ticket.status.value} → {payload.status}. Allowed: {allowed}",
            )
        db.add(TicketTransition(
            id=str(uuid.uuid4()),
            ticket_id=ticket.id,
            from_status=ticket.status.value,
            to_status=payload.status,
            actor=current_user.full_name,
            actor_id=current_user.id,
            at=now,
            reason=payload.note,
        ))
        activities.append(TicketActivity(
            id=str(uuid.uuid4()), ticket_id=ticket.id,
            actor_id=current_user.id, actor_name=current_user.full_name,
            action="status_changed",
            old_value=ticket.status.value, new_value=payload.status,
        ))
        ticket.status = TicketStatus(payload.status)
        if payload.status == TicketStatus.resolved.value:
            ticket.resolved_at = now
        if payload.status == TicketStatus.in_progress.value and not ticket.first_response_at:
            ticket.first_response_at = now

    if payload.confirmed_category and payload.confirmed_category != getattr(ticket.confirmed_category, 'value', None):
        prev_cat = getattr(ticket.confirmed_category, 'value', ticket.category.value if ticket.category else None)
        db.add(FeedbackLog(
            id=str(uuid.uuid4()),
            ticket_id=ticket.id,
            predicted_category=ticket.category.value if ticket.category else None,
            corrected_category=payload.confirmed_category,
            actor_id=current_user.id,
            actor_name=current_user.full_name,
            reason=payload.note,
            created_at=now,
        ))
        activities.append(TicketActivity(
            id=str(uuid.uuid4()), ticket_id=ticket.id,
            actor_id=current_user.id, actor_name=current_user.full_name,
            action="category_corrected",
            old_value=prev_cat,
            new_value=payload.confirmed_category,
        ))
        ticket.confirmed_category = TicketCategory(payload.confirmed_category)
        routing = determine_routing(payload.confirmed_category, ticket.description)
        ticket.priority = TicketPriority(routing["priority"])
        ticket.assigned_department = routing["department"]
        ticket.sla_due_at = now + timedelta(hours=routing["sla_hours"])

    if payload.priority:
        ticket.priority = TicketPriority(payload.priority)

    if payload.assigned_department:
        ticket.assigned_department = payload.assigned_department

    if payload.assigned_staff_id is not None:
        activities.append(TicketActivity(
            id=str(uuid.uuid4()), ticket_id=ticket.id,
            actor_id=current_user.id, actor_name=current_user.full_name,
            action="assigned",
            old_value=ticket.assigned_staff_id,
            new_value=payload.assigned_staff_id,
        ))
        ticket.assigned_staff_id = payload.assigned_staff_id or None
        if payload.assigned_staff_id and ticket.status == TicketStatus.open:
            db.add(TicketTransition(
                id=str(uuid.uuid4()),
                ticket_id=ticket.id,
                from_status=TicketStatus.open.value,
                to_status=TicketStatus.in_progress.value,
                actor=current_user.full_name,
                actor_id=current_user.id,
                at=now,
                reason="Assigned to staff",
            ))
            ticket.status = TicketStatus.in_progress
            if not ticket.first_response_at:
                ticket.first_response_at = now

    if payload.staff_response:
        ticket.staff_response = payload.staff_response
        activities.append(TicketActivity(
            id=str(uuid.uuid4()), ticket_id=ticket.id,
            actor_id=current_user.id, actor_name=current_user.full_name,
            action="staff_replied",
            note=payload.staff_response[:100],
        ))

    if payload.is_ai_reviewed is not None:
        ticket.is_ai_reviewed = payload.is_ai_reviewed

    if payload.note:
        activities.append(TicketActivity(
            id=str(uuid.uuid4()), ticket_id=ticket.id,
            actor_id=current_user.id, actor_name=current_user.full_name,
            action="note_added", note=payload.note,
        ))

    for act in activities:
        db.add(act)

    db.commit()
    db.refresh(ticket)
    return _ticket_to_full_response(ticket, db)
