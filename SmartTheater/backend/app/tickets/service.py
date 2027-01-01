"""
Support ticket domain service:
- Full SRS triage pipeline (Submitted -> PII_Sanitized -> Classified -> Escalated|Auto_Routed|Manual_Triage)
- Strict ticket state machine validation
- WebSocket broadcast manager for staff live queue updates
- Staff SLA breach check and Resolved auto-close sweep
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import logging
from typing import Any, Optional

from fastapi import HTTPException, WebSocket
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.models.booking import Booking, BookingItem
from app.models.support_ticket import (
    FeedbackLog,
    PredictionLog,
    RuleDecisionLog,
    StaffNotification,
    SupportTicket,
    TicketActivity,
    TicketCategory,
    TicketPriority,
    TicketSentiment,
    TicketStatus,
    TicketTransition,
)
from app.models.theater import Show
from app.models.user import User, UserRole
from app.services.activity_service import record_activity
from app.services.email_service import send_email
from app.services.routing_service import CATEGORY_TO_DEPARTMENT
from app.utils.crypto import encrypt_text
from app.tickets.classifier import (
    ModelNotLoadedError,
    is_model_loaded,
    load_model,
    predict_preprocessed,
)
from app.tickets.enrichment import enrich_ticket
from app.tickets.pii import mask_pii
from app.tickets.preprocessing import run as preprocess_run
from app.tickets.rules import evaluate_ticket_rules, load_rules

logger = logging.getLogger(__name__)

# Valid manual transitions once triaged
ALLOWED_STAFF_TRANSITIONS: dict[str, set[str]] = {
    TicketStatus.submitted.value: {TicketStatus.pii_sanitized.value},
    TicketStatus.pii_sanitized.value: {TicketStatus.classified.value},
    TicketStatus.classified.value: {
        TicketStatus.auto_routed.value,
        TicketStatus.manual_triage.value,
        TicketStatus.escalated.value,
    },
    TicketStatus.auto_routed.value: {
        TicketStatus.in_progress.value,
        TicketStatus.escalated.value,
    },
    TicketStatus.manual_triage.value: {
        TicketStatus.auto_routed.value,
        TicketStatus.in_progress.value,
        TicketStatus.escalated.value,
    },
    TicketStatus.escalated.value: {
        TicketStatus.in_progress.value,
    },
    TicketStatus.in_progress.value: {
        TicketStatus.escalated.value,
        TicketStatus.resolved.value,
    },
    TicketStatus.resolved.value: {
        TicketStatus.closed.value,
        TicketStatus.in_progress.value,
    },
    TicketStatus.closed.value: set(),
}

ACTIVE_SLA_STATUSES = [
    TicketStatus.auto_routed,
    TicketStatus.manual_triage,
    TicketStatus.escalated,
    TicketStatus.in_progress,
]

PRIORITY_RANK = {
    TicketPriority.p1_critical.value: 0,
    TicketPriority.p2_high.value: 1,
    TicketPriority.p3_medium.value: 2,
    TicketPriority.p4_low.value: 3,
}


class TicketWebSocketManager:
    """Manages active staff WebSocket connections for live queue notifications."""

    def __init__(self) -> None:
        self._connections: dict[WebSocket, Optional[str]] = {}
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    async def connect(self, websocket: WebSocket, theater_id: Optional[str] = None) -> None:
        await websocket.accept()
        self._connections[websocket] = theater_id
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            pass

    def disconnect(self, websocket: WebSocket) -> None:
        self._connections.pop(websocket, None)

    async def broadcast(self, event: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        event_tid = event.get("theater_id")
        for ws, ws_tid in list(self._connections.items()):
            # Theater-scoped sockets only receive events matching their exact theater_id
            if ws_tid is not None and event_tid != ws_tid:
                continue
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)

    def broadcast_from_sync(self, event: dict[str, Any]) -> None:
        if not self._connections or self._loop is None:
            return
        try:
            asyncio.run_coroutine_threadsafe(self.broadcast(event), self._loop)
        except Exception as exc:
            logger.debug("WebSocket sync broadcast skipped: %s", exc)


ticket_ws_manager = TicketWebSocketManager()


def generate_ticket_reference(db: Session) -> str:
    """Generate sequential references like ST-1049."""
    refs = db.query(SupportTicket.reference).all()
    max_num = 1048
    for (ref,) in refs:
        if ref and ref.startswith("ST-"):
            try:
                num = int(ref.split("-", 1)[1])
                if num > max_num:
                    max_num = num
            except ValueError:
                continue
    return f"ST-{max_num + 1}"


def validate_transition(from_status: str, to_status: str) -> None:
    if from_status == to_status:
        return
    allowed = ALLOWED_STAFF_TRANSITIONS.get(from_status, set())
    if to_status not in allowed:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "INVALID_STATE_TRANSITION",
                "message": f"Invalid ticket transition from '{from_status}' to '{to_status}'.",
                "details": {"from": from_status, "to": to_status, "allowed": sorted(allowed)},
            },
        )


def _record_transition(
    db: Session,
    ticket: SupportTicket,
    from_status: Optional[str],
    to_status: str,
    actor: str,
    actor_id: Optional[str] = None,
    reason: Optional[str] = None,
    at: Optional[datetime] = None,
) -> None:
    db.add(
        TicketTransition(
            ticket_id=ticket.id,
            from_status=from_status,
            to_status=to_status,
            actor=actor,
            actor_id=actor_id,
            at=at or datetime.now(timezone.utc),
            reason=reason,
        )
    )


def _record_activity(
    db: Session,
    ticket: SupportTicket,
    action: str,
    actor_name: str,
    actor_id: Optional[str] = None,
    old_value: Optional[str] = None,
    new_value: Optional[str] = None,
    note: Optional[str] = None,
) -> None:
    db.add(
        TicketActivity(
            ticket_id=ticket.id,
            actor_id=actor_id,
            actor_name=actor_name,
            action=action,
            old_value=old_value,
            new_value=new_value,
            note=note,
        )
    )


def _resolve_linked_booking(
    db: Session,
    *,
    booking_id: Optional[str],
    related_booking_ref: Optional[str],
    current_user: Optional[User],
) -> tuple[Optional[Booking], Optional[datetime]]:
    if booking_id or related_booking_ref:
        if current_user is None:
            raise HTTPException(
                status_code=401,
                detail="Please sign in to link a support ticket to a booking.",
            )
    booking: Optional[Booking] = None
    if booking_id:
        booking = (
            db.query(Booking)
            .options(joinedload(Booking.items).joinedload(BookingItem.show))
            .filter(Booking.id == booking_id)
            .first()
        )
        if not booking:
            raise HTTPException(status_code=404, detail="Linked booking not found.")
    elif related_booking_ref:
        booking = (
            db.query(Booking)
            .options(joinedload(Booking.items).joinedload(BookingItem.show))
            .filter(Booking.reference == related_booking_ref.strip())
            .first()
        )

    if booking and current_user and current_user.role == UserRole.customer:
        if booking.user_id != current_user.id:
            raise HTTPException(
                status_code=403,
                detail="You can only link support tickets to your own bookings.",
            )

    show_dt: Optional[datetime] = None
    if booking and booking.items:
        first_item = booking.items[0]
        if first_item.show is not None:
            show_dt = first_item.show.show_datetime

    return booking, show_dt


def create_ticket_with_pipeline(
    db: Session,
    *,
    subject: str,
    description: str,
    booking_id: Optional[str] = None,
    related_booking_ref: Optional[str] = None,
    customer_name: Optional[str] = None,
    customer_email: Optional[str] = None,
    current_user: Optional[User] = None,
    include_debug_trace: bool = False,
) -> tuple[SupportTicket, Optional[dict[str, Any]]]:
    """
    Execute the complete Phase B5 ticket pipeline and persist every intermediate transition & log.
    """
    booking, show_dt = _resolve_linked_booking(
        db,
        booking_id=booking_id,
        related_booking_ref=related_booking_ref,
        current_user=current_user,
    )

    if not is_model_loaded():
        load_model()

    now = datetime.now(timezone.utc)
    raw_combined = f"{subject.strip()}\n{description.strip()}"
    masked_combined = mask_pii(raw_combined)
    masked_subject = mask_pii(subject.strip())
    masked_desc = mask_pii(description.strip())

    clean_text, trace_steps = preprocess_run(masked_desc, subject=masked_subject, trace=True)

    try:
        pred = predict_preprocessed(clean_text)
        pred_category = pred.category
        pred_confidence = pred.confidence
        all_scores = pred.all_scores
        model_version = pred.model_version
    except ModelNotLoadedError:
        pred_category = "Technical Issues"
        pred_confidence = 0.0
        all_scores = {}
        model_version = "unavailable"

    rule_res = evaluate_ticket_rules(
        raw_text=masked_combined,
        predicted_category=pred_category,
        confidence=pred_confidence,
        show_datetime=show_dt,
        now=now,
    )

    enrichment = enrich_ticket(
        masked_combined,
        related_booking_ref=(booking.reference if booking else related_booking_ref),
    )

    final_status = TicketStatus(rule_res["status"])
    final_priority = TicketPriority(rule_res["priority"])
    try:
        category_enum = TicketCategory(pred_category)
    except ValueError:
        category_enum = TicketCategory.technical

    try:
        sentiment_enum = TicketSentiment(enrichment["sentiment"])
    except ValueError:
        sentiment_enum = TicketSentiment.neutral

    ref = generate_ticket_reference(db)
    actor_display = current_user.full_name if current_user else (customer_name or "Customer")

    ticket = SupportTicket(
        reference=ref,
        customer_id=current_user.id if current_user else None,
        customer_email=customer_email or (current_user.email if current_user else None),
        customer_name=customer_name or (current_user.full_name if current_user else None),
        booking_id=booking.id if booking else None,
        theater_id=booking.theater_id if booking else None,
        related_booking_ref=(booking.reference if booking else related_booking_ref),
        subject=subject.strip(),
        description=description.strip(),
        raw_text=encrypt_text(raw_combined),
        masked_text=masked_combined,
        category=category_enum,
        confidence=pred_confidence,
        summary=enrichment["summary"],
        sentiment=sentiment_enum,
        entities=enrichment["entities"],
        model_version=model_version,
        priority=final_priority,
        sla_due_at=rule_res["sla_due_at"],
        sla_breached=False,
        assigned_department=rule_res["department"],
        escalation_reason=rule_res["escalation_reason"],
        safety_critical=bool(rule_res["safety_critical"]),
        needs_staff_confirmation=bool(rule_res["needs_staff_confirmation"]),
        ai_enrichment_unavailable=bool(enrichment["ai_enrichment_unavailable"]),
        is_ai_reviewed=False,
        status=final_status,
    )
    db.add(ticket)
    db.flush()

    # Exact transition chain: None -> Submitted -> PII_Sanitized -> Classified -> Final routed state
    _record_transition(db, ticket, None, TicketStatus.submitted.value, actor_display,
                       actor_id=(current_user.id if current_user else None), reason="Ticket submitted", at=now)
    _record_transition(db, ticket, TicketStatus.submitted.value, TicketStatus.pii_sanitized.value, "system",
                       reason="PII masked prior to AI processing", at=now)
    _record_transition(db, ticket, TicketStatus.pii_sanitized.value, TicketStatus.classified.value, "system",
                       reason=f"Classified as {pred_category} ({pred_confidence:.4f})", at=now)
    _record_transition(db, ticket, TicketStatus.classified.value, final_status.value, "system",
                       reason="; ".join(rule_res["matched_rules"]), at=now)

    _record_activity(
        db,
        ticket,
        action="created",
        actor_name=actor_display,
        actor_id=(current_user.id if current_user else None),
        new_value=final_status.value,
        note=f"Triaged as {pred_category} ({pred_confidence:.2%}) -> {rule_res['department']} [{final_priority.value}]",
    )

    db.add(
        PredictionLog(
            ticket_id=ticket.id,
            model_version=model_version,
            predicted_category=pred_category,
            confidence=pred_confidence,
            all_scores=all_scores,
            masked_text=masked_combined,
        )
    )

    db.add(
        RuleDecisionLog(
            ticket_id=ticket.id,
            category=pred_category,
            priority=final_priority.value,
            department=rule_res["department"],
            escalation_reason=rule_res["escalation_reason"],
            matched_rules=rule_res["matched_rules"],
            sla_hours=max(1, round(rule_res["sla_minutes"] / 60)) if rule_res["sla_minutes"] >= 60 else 1,
        )
    )

    if ticket.safety_critical:
        db.add(
            StaffNotification(
                ticket_id=ticket.id,
                department=ticket.assigned_department,
                title=f"URGENT P1 Safety Escalation: {ticket.reference}",
                message=rule_res["escalation_reason"] or "Safety-critical ticket escalated to duty queue.",
                priority=final_priority.value,
            )
        )

    db.commit()
    db.refresh(ticket)

    if ticket.customer_email:
        send_email(
            ticket.customer_email,
            f"SmartTheater Support Ticket {ticket.reference} Received",
            f"Your ticket {ticket.reference} has been logged with status {ticket.status.value} "
            f"and routed to {ticket.assigned_department} ({ticket.priority.value}).",
        )

    ws_event = {
        "event": "ticket.safety_escalated" if ticket.safety_critical else "ticket.created",
        "ticket_id": ticket.id,
        "reference": ticket.reference,
        "status": ticket.status.value,
        "priority": ticket.priority.value,
        "category": ticket.category.value if ticket.category else None,
        "department": ticket.assigned_department,
        "safety_critical": ticket.safety_critical,
        "theater_id": ticket.theater_id,
    }
    ticket_ws_manager.broadcast_from_sync(ws_event)

    debug_payload = None
    if include_debug_trace:
        debug_payload = {
            "masked_text": masked_combined,
            "preprocessed_text": clean_text,
            "preprocessing_steps": trace_steps,
            "all_scores": all_scores,
            "matched_rules": rule_res["matched_rules"],
        }

    return ticket, debug_payload


def transition_ticket_status(
    db: Session,
    ticket: SupportTicket,
    *,
    to_status: TicketStatus,
    staff_user: User,
    reason: Optional[str] = None,
    staff_response: Optional[str] = None,
) -> SupportTicket:
    old_status = ticket.status.value
    validate_transition(old_status, to_status.value)
    now = datetime.now(timezone.utc)

    ticket.status = to_status
    if ticket.first_response_at is None and to_status in (TicketStatus.in_progress, TicketStatus.resolved):
        ticket.first_response_at = now
    if to_status == TicketStatus.in_progress and ticket.assigned_staff_id is None:
        ticket.assigned_staff_id = staff_user.id
    if to_status == TicketStatus.resolved:
        ticket.resolved_at = now
        if ticket.confirmed_category is None and ticket.category is not None:
            ticket.confirmed_category = ticket.category
            ticket.is_ai_reviewed = True
    if to_status == TicketStatus.in_progress and old_status == TicketStatus.resolved.value:
        ticket.resolved_at = None

    if staff_response is not None:
        ticket.staff_response = staff_response

    _record_transition(
        db, ticket, old_status, to_status.value, staff_user.full_name, actor_id=staff_user.id, reason=reason, at=now
    )
    _record_activity(
        db,
        ticket,
        action="status_changed",
        actor_name=staff_user.full_name,
        actor_id=staff_user.id,
        old_value=old_status,
        new_value=to_status.value,
        note=reason or staff_response,
    )
    record_activity(
        db,
        actor=staff_user,
        action=f"ticket.{to_status.value.lower()}",
        entity_type="support_ticket",
        entity_id=ticket.id,
        summary=f"Ticket {ticket.reference} transitioned {old_status} -> {to_status.value}",
        details={"reference": ticket.reference, "from_status": old_status, "to_status": to_status.value},
    )
    db.commit()
    db.refresh(ticket)

    if ticket.customer_email:
        try:
            send_email(
                ticket.customer_email,
                f"SmartTheater Ticket {ticket.reference} Status Updated: {to_status.value}",
                f"Your ticket {ticket.reference} is now {to_status.value}."
                + (f" Note: {staff_response}" if staff_response else ""),
            )
        except Exception:
            pass

    ticket_ws_manager.broadcast_from_sync({
        "event": "ticket.updated",
        "ticket_id": ticket.id,
        "reference": ticket.reference,
        "status": ticket.status.value,
        "priority": ticket.priority.value,
        "theater_id": ticket.theater_id,
    })
    return ticket


def apply_category_correction(
    db: Session,
    ticket: SupportTicket,
    *,
    corrected_category_str: str,
    staff_user: User,
    reason: Optional[str] = None,
    action_label: str = "correct_category",
    transition_from_manual_triage: bool = False,
) -> SupportTicket:
    try:
        new_cat = TicketCategory(corrected_category_str)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid category '{corrected_category_str}'. Allowed: {[c.value for c in TicketCategory]}",
        ) from exc

    old_confirmed = ticket.confirmed_category.value if ticket.confirmed_category else (
        ticket.category.value if ticket.category else None
    )
    predicted_val = ticket.category.value if ticket.category else None

    ticket.confirmed_category = new_cat
    ticket.is_ai_reviewed = True
    ticket.needs_staff_confirmation = False
    new_dept = CATEGORY_TO_DEPARTMENT.get(new_cat.value, ticket.assigned_department)
    if not getattr(ticket, "safety_critical", False):
        ticket.assigned_department = new_dept

    if transition_from_manual_triage and ticket.status == TicketStatus.manual_triage:
        old_status = ticket.status.value
        ticket.status = TicketStatus.auto_routed
        _record_transition(
            db, ticket, old_status, TicketStatus.auto_routed.value, staff_user.full_name,
            actor_id=staff_user.id, reason=reason or f"Category assigned to {new_cat.value}",
        )

    _record_activity(
        db,
        ticket,
        action=action_label,
        actor_name=staff_user.full_name,
        actor_id=staff_user.id,
        old_value=old_confirmed,
        new_value=new_cat.value,
        note=reason,
    )
    record_activity(
        db,
        actor=staff_user,
        action=f"ticket.{action_label}",
        entity_type="support_ticket",
        entity_id=ticket.id,
        summary=f"Ticket {ticket.reference} category set {old_confirmed or 'None'} -> {new_cat.value}",
        details={"reference": ticket.reference, "category": new_cat.value},
    )

    db.add(
        FeedbackLog(
            ticket_id=ticket.id,
            masked_text=ticket.masked_text or mask_pii(f"{ticket.subject}\n{ticket.description}"),
            predicted_category=predicted_val,
            confidence=ticket.confidence,
            corrected_category=new_cat.value,
            actor_id=staff_user.id,
            actor_name=staff_user.full_name,
            reason=reason,
        )
    )
    db.commit()
    db.refresh(ticket)
    return ticket


def sweep_tickets_sla_and_autoclose(db: Session, now: Optional[datetime] = None) -> dict[str, int]:
    """
    1. Flag active tickets whose sla_due_at has passed and log StaffNotification.
    2. Auto-close Resolved tickets after AUTO_CLOSE_HOURS.
    """
    now = now or datetime.now(timezone.utc)
    breached_count = 0
    autoclosed_count = 0

    active_tickets = (
        db.query(SupportTicket)
        .filter(
            SupportTicket.status.in_(ACTIVE_SLA_STATUSES),
            SupportTicket.sla_breached == False,
            SupportTicket.sla_due_at.isnot(None),
        )
        .all()
    )
    for t in active_tickets:
        due = t.sla_due_at if t.sla_due_at.tzinfo else t.sla_due_at.replace(tzinfo=timezone.utc)
        if due <= now:
            t.sla_breached = True
            _record_activity(
                db, t, action="sla_breached", actor_name="system",
                new_value="sla_breached=true", note=f"SLA expired at {due.isoformat()}",
            )
            db.add(
                StaffNotification(
                    ticket_id=t.id,
                    department=t.assigned_department,
                    title=f"SLA Breached: {t.reference}",
                    message=f"Ticket {t.reference} exceeded SLA due at {due.isoformat()}.",
                    priority=t.priority.value,
                )
            )
            breached_count += 1

    cutoff = now - timedelta(hours=settings.AUTO_CLOSE_HOURS)
    resolved_tickets = (
        db.query(SupportTicket)
        .filter(
            SupportTicket.status == TicketStatus.resolved,
            SupportTicket.resolved_at.isnot(None),
        )
        .all()
    )
    for t in resolved_tickets:
        res_at = t.resolved_at if t.resolved_at.tzinfo else t.resolved_at.replace(tzinfo=timezone.utc)
        if res_at <= cutoff:
            t.status = TicketStatus.closed
            _record_transition(
                db, t, TicketStatus.resolved.value, TicketStatus.closed.value,
                actor="system", reason=f"Auto-closed after {settings.AUTO_CLOSE_HOURS}h", at=now,
            )
            _record_activity(
                db, t, action="auto_closed", actor_name="system",
                old_value=TicketStatus.resolved.value, new_value=TicketStatus.closed.value,
                note=f"Auto-closed after {settings.AUTO_CLOSE_HOURS}h in Resolved state",
            )
            autoclosed_count += 1

    if breached_count or autoclosed_count:
        db.commit()

    purged = purge_expired_raw_ticket_text(db, now=now)
    return {"sla_breached": breached_count, "auto_closed": autoclosed_count, "raw_text_purged": purged}


def purge_expired_raw_ticket_text(db: Session, now: Optional[datetime] = None) -> int:
    """Purge encrypted raw_text older than RAW_TEXT_RETENTION_DAYS (data retention policy)."""
    now = now or datetime.now(timezone.utc)
    retention_cutoff = now - timedelta(days=settings.RAW_TEXT_RETENTION_DAYS)
    rows = (
        db.query(SupportTicket)
        .filter(
            SupportTicket.raw_text.isnot(None),
            SupportTicket.created_at <= retention_cutoff,
        )
        .all()
    )
    for t in rows:
        t.raw_text = None
    if rows:
        db.commit()
    return len(rows)


def sort_staff_tickets(tickets: list[SupportTicket]) -> list[SupportTicket]:
    """Sort staff queue P1-CRITICAL first, then shortest SLA remaining."""
    far_future = datetime(9999, 12, 31, tzinfo=timezone.utc)

    def _key(t: SupportTicket):
        p_rank = PRIORITY_RANK.get(t.priority.value if hasattr(t.priority, "value") else str(t.priority), 99)
        if t.sla_due_at is not None:
            due = t.sla_due_at if t.sla_due_at.tzinfo else t.sla_due_at.replace(tzinfo=timezone.utc)
        else:
            due = far_future
        return (p_rank, due)

    return sorted(tickets, key=_key)

