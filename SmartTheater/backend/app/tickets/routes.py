"""
Phase B5 Support Ticket & ML Ops API routes:
  - /support-tickets/*
  - /ws/staff/tickets (WebSocket)
  - /admin/model/metrics, /admin/feedback/export, /admin/model/retrain, /admin/rules
"""

from __future__ import annotations

import csv
from datetime import datetime, timezone
import io
import json
import re
from typing import Any, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import (
    assert_theater_access,
    get_current_user,
    get_optional_user,
    get_scoped_theater_id,
    is_theater_scoped,
    require_admin,
    require_staff,
    require_super_admin,
)
from app.core.config import settings
from app.core.security import decode_access_token
from app.db.session import get_db
from app.models.support_ticket import (
    FeedbackLog,
    RulesConfigVersion,
    StaffNotification,
    SupportTicket,
    TicketActivity,
    TicketPriority,
    TicketStatus,
)
from app.models.user import RevokedToken, User, UserRole
from app.schemas import (
    PreprocessRequest,
    RulesUpdateRequest,
    TicketActionRequest,
    TicketCategoryActionRequest,
    TicketCreateRequest,
    TicketListResponse,
    TicketResponse,
    TicketUpdateRequest,
)
from app.tickets.classifier import (
    get_current_metrics,
    get_model_version,
    is_model_loaded,
    train_model,
)
from app.tickets.pii import mask_pii
from app.tickets.preprocessing import run as preprocess_run
from app.tickets.rules import load_rules, save_rules
from app.tickets.service import (
    apply_category_correction,
    create_ticket_with_pipeline,
    sort_staff_tickets,
    ticket_ws_manager,
    transition_ticket_status,
)
from app.services.activity_service import record_activity
from app.utils.pagination import paginate_query
from app.utils.rate_limit import rate_limit_dependency

router = APIRouter(prefix="/support-tickets", tags=["Support Tickets"])
ws_router = APIRouter(tags=["Support Tickets"])
admin_ml_router = APIRouter(prefix="/admin", tags=["Admin & ML Ops"])


def _ticket_to_full_response(
    ticket: SupportTicket, db: Session, debug_trace: Optional[dict[str, Any]] = None
) -> TicketResponse:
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
        theater_id=ticket.theater_id,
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
        sla_breached=bool(ticket.sla_breached),
        assigned_department=ticket.assigned_department,
        escalation_reason=ticket.escalation_reason,
        safety_critical=bool(ticket.safety_critical),
        needs_staff_confirmation=bool(ticket.needs_staff_confirmation),
        ai_enrichment_unavailable=bool(ticket.ai_enrichment_unavailable),
        assigned_staff_id=ticket.assigned_staff_id,
        assigned_staff_name=staff_name,
        is_ai_reviewed=bool(ticket.is_ai_reviewed),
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
        debug_trace=debug_trace,
    )


def _get_ticket_or_404(db: Session, ticket_id: str) -> SupportTicket:
    ticket = (
        db.query(SupportTicket)
        .options(joinedload(SupportTicket.transitions), joinedload(SupportTicket.activities))
        .filter(SupportTicket.id == ticket_id)
        .first()
    )
    if not ticket:
        raise HTTPException(status_code=404, detail="Support ticket not found.")
    return ticket


@router.post(
    "/preprocess",
    dependencies=[Depends(rate_limit_dependency("ticket_preprocess", lambda: 60, 60))],
)
def preprocess_preview(
    payload: PreprocessRequest,
    current_user: Optional[User] = Depends(get_optional_user),
):
    """Run PII masking + deterministic preprocessing pipeline with step-by-step trace."""
    masked_subject = mask_pii(payload.subject)
    masked_desc = mask_pii(payload.description)
    clean_text, steps = preprocess_run(masked_desc, subject=masked_subject, trace=True)
    return {
        "masked_text": f"{masked_subject} {masked_desc}".strip(),
        "preprocessed_text": clean_text,
        "steps": steps,
    }


@router.post(
    "",
    response_model=TicketResponse,
    status_code=201,
    dependencies=[Depends(rate_limit_dependency("support_ticket", lambda: settings.RATELIMIT_TICKET_PER_MIN, 60))],
)
def submit_ticket(
    payload: TicketCreateRequest,
    debug: bool = Query(False),
    current_user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Submit a customer support ticket and run the full PII -> SVM -> Rules -> Enrichment pipeline."""
    allow_debug = bool(debug and settings.ENV.lower() != "production")
    ticket, debug_trace = create_ticket_with_pipeline(
        db,
        subject=payload.subject,
        description=payload.description,
        booking_id=payload.booking_id,
        related_booking_ref=payload.related_booking_ref,
        customer_name=payload.customer_name,
        customer_email=str(payload.customer_email) if payload.customer_email else None,
        current_user=current_user,
        include_debug_trace=allow_debug,
    )
    return _ticket_to_full_response(ticket, db, debug_trace=debug_trace)


@router.get("", response_model=List[TicketListResponse])
def list_my_tickets(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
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
    if status_filter:
        try:
            validated_st = TicketStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid ticket status '{status_filter}'. Allowed: {[s.value for s in TicketStatus]}",
            ) from exc
        q = q.filter(SupportTicket.status == validated_st)
    return paginate_query(q, page=page, page_size=page_size, response=response)


@router.get("/staff/all", response_model=List[TicketListResponse])
@router.get("/all", response_model=List[TicketListResponse], include_in_schema=False)
def list_all_tickets_staff(
    response: Response,
    status_filter: Optional[str] = Query(None, alias="status"),
    priority_filter: Optional[str] = Query(None, alias="priority"),
    category_filter: Optional[str] = Query(None, alias="category"),
    department_filter: Optional[str] = Query(None, alias="department"),
    is_ai_reviewed: Optional[bool] = Query(None),
    search: Optional[str] = Query(None),
    mine_only: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Staff/Admin: view all tickets sorted P1-CRITICAL first, then shortest SLA remaining."""
    q = db.query(SupportTicket).options(joinedload(SupportTicket.activities))
    if is_theater_scoped(current_user):
        scoped_tid = get_scoped_theater_id(current_user)
        q = q.filter(SupportTicket.theater_id == scoped_tid)

    if status_filter:
        try:
            validated_st = TicketStatus(status_filter)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid status '{status_filter}'.") from exc
        q = q.filter(SupportTicket.status == validated_st)
    if priority_filter:
        try:
            validated_pr = TicketPriority(priority_filter)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid priority '{priority_filter}'.") from exc
        q = q.filter(SupportTicket.priority == validated_pr)
    if category_filter:
        try:
            validated_cat = TicketCategory(category_filter)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid category '{category_filter}'.") from exc
        q = q.filter(
            (SupportTicket.confirmed_category == validated_cat)
            | ((SupportTicket.confirmed_category.is_(None)) & (SupportTicket.category == validated_cat))
        )
    if department_filter:
        q = q.filter(SupportTicket.assigned_department == department_filter)
    if is_ai_reviewed is not None:
        q = q.filter(SupportTicket.is_ai_reviewed == is_ai_reviewed)
    if mine_only:
        q = q.filter(SupportTicket.assigned_staff_id == current_user.id)
    if search:
        like = f"%{search}%"
        q = q.filter(
            SupportTicket.subject.ilike(like)
            | SupportTicket.reference.ilike(like)
            | SupportTicket.description.ilike(like)
        )

    all_matching = sort_staff_tickets(q.all())
    total = len(all_matching)
    offset = (page - 1) * page_size
    sliced = all_matching[offset : offset + page_size]
    response.headers["X-Total-Count"] = str(total)
    response.headers["X-Page"] = str(page)
    response.headers["X-Page-Size"] = str(page_size)
    return sliced


@router.get("/staff/notifications")
def list_staff_notifications(
    unread_only: bool = Query(False),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Staff/Admin: view safety escalation and SLA breach notifications."""
    q = db.query(StaffNotification)
    if is_theater_scoped(current_user):
        q = q.join(SupportTicket, SupportTicket.id == StaffNotification.ticket_id).filter(
            SupportTicket.theater_id == current_user.theater_id
        )
    q = q.order_by(StaffNotification.created_at.desc())
    if unread_only:
        q = q.filter(StaffNotification.is_read == False)
    items = q.limit(100).all()
    return [
        {
            "id": n.id,
            "ticket_id": n.ticket_id,
            "department": n.department,
            "title": n.title,
            "message": n.message,
            "priority": n.priority,
            "is_read": n.is_read,
            "created_at": n.created_at,
        }
        for n in items
    ]


@router.get("/{ticket_id}", response_model=TicketResponse)
def get_ticket_detail(
    ticket_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Customer (own ticket) or Staff/Admin: view full ticket detail with transitions and audit trail."""
    ticket = _get_ticket_or_404(db, ticket_id)
    if current_user.role == UserRole.customer and ticket.customer_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied.")
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    return _ticket_to_full_response(ticket, db)


@router.patch("/{ticket_id}/take", response_model=TicketResponse)
def take_ticket(
    ticket_id: str,
    payload: TicketActionRequest = TicketActionRequest(),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    ticket.assigned_staff_id = current_user.id
    updated = transition_ticket_status(
        db,
        ticket,
        to_status=TicketStatus.in_progress,
        staff_user=current_user,
        reason=payload.reason or payload.note or "Claimed by staff",
    )
    return _ticket_to_full_response(updated, db)


@router.patch("/{ticket_id}/acknowledge", response_model=TicketResponse)
def acknowledge_escalated_ticket(
    ticket_id: str,
    payload: TicketActionRequest = TicketActionRequest(),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    db.query(StaffNotification).filter(StaffNotification.ticket_id == ticket.id).update({"is_read": True})
    ticket.assigned_staff_id = current_user.id
    updated = transition_ticket_status(
        db,
        ticket,
        to_status=TicketStatus.in_progress,
        staff_user=current_user,
        reason=payload.reason or payload.note or "Escalated incident acknowledged",
    )
    return _ticket_to_full_response(updated, db)


@router.patch("/{ticket_id}/resolve", response_model=TicketResponse)
def resolve_ticket(
    ticket_id: str,
    payload: TicketActionRequest = TicketActionRequest(),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    updated = transition_ticket_status(
        db,
        ticket,
        to_status=TicketStatus.resolved,
        staff_user=current_user,
        reason=payload.reason or payload.note or "Resolved by support staff",
        staff_response=payload.staff_response,
    )
    return _ticket_to_full_response(updated, db)


@router.patch("/{ticket_id}/close", response_model=TicketResponse)
def close_ticket(
    ticket_id: str,
    payload: TicketActionRequest = TicketActionRequest(),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    updated = transition_ticket_status(
        db,
        ticket,
        to_status=TicketStatus.closed,
        staff_user=current_user,
        reason=payload.reason or payload.note or "Closed by support staff",
    )
    return _ticket_to_full_response(updated, db)


@router.patch("/{ticket_id}/reopen", response_model=TicketResponse)
def reopen_ticket(
    ticket_id: str,
    payload: TicketActionRequest = TicketActionRequest(),
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    updated = transition_ticket_status(
        db,
        ticket,
        to_status=TicketStatus.in_progress,
        staff_user=current_user,
        reason=payload.reason or payload.note or "Reopened by support staff",
    )
    return _ticket_to_full_response(updated, db)


@router.patch("/{ticket_id}/assign-category", response_model=TicketResponse)
def assign_ticket_category(
    ticket_id: str,
    payload: TicketCategoryActionRequest,
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    updated = apply_category_correction(
        db,
        ticket,
        corrected_category_str=payload.category,
        staff_user=current_user,
        reason=payload.reason or "Staff assigned category from Manual_Triage",
        action_label="assign_category",
        transition_from_manual_triage=True,
    )
    return _ticket_to_full_response(updated, db)


@router.patch("/{ticket_id}/correct-category", response_model=TicketResponse)
def correct_ticket_category(
    ticket_id: str,
    payload: TicketCategoryActionRequest,
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)
    updated = apply_category_correction(
        db,
        ticket,
        corrected_category_str=payload.category,
        staff_user=current_user,
        reason=payload.reason or "Staff category correction",
        action_label="correct_category",
        transition_from_manual_triage=False,
    )
    return _ticket_to_full_response(updated, db)


@router.patch("/{ticket_id}", response_model=TicketResponse)
def update_ticket_compat(
    ticket_id: str,
    payload: TicketUpdateRequest,
    current_user: User = Depends(require_staff),
    db: Session = Depends(get_db),
):
    """Backward-compatible staff update endpoint delegating to strict Phase B5 state machine & FeedbackLog."""
    ticket = _get_ticket_or_404(db, ticket_id)
    if is_theater_scoped(current_user):
        assert_theater_access(current_user, ticket.theater_id)

    if payload.confirmed_category is not None:
        ticket = apply_category_correction(
            db,
            ticket,
            corrected_category_str=payload.confirmed_category,
            staff_user=current_user,
            reason=payload.note,
            action_label="category_confirmed",
            transition_from_manual_triage=(ticket.status == TicketStatus.manual_triage),
        )

    if payload.priority is not None:
        try:
            new_prio = TicketPriority(payload.priority)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid priority '{payload.priority}'.") from exc
        old_p = ticket.priority.value
        ticket.priority = new_prio
        db.add(
            TicketActivity(
                ticket_id=ticket.id,
                actor_id=current_user.id,
                actor_name=current_user.full_name,
                action="priority_changed",
                old_value=old_p,
                new_value=new_prio.value,
                note=payload.note,
            )
        )

    if payload.assigned_department is not None:
        ticket.assigned_department = payload.assigned_department
    if payload.assigned_staff_id is not None:
        if payload.assigned_staff_id == "":
            ticket.assigned_staff_id = None
        else:
            assignee = (
                db.query(User)
                .filter(
                    User.id == payload.assigned_staff_id,
                    User.is_active == True,
                    User.role.in_([
                        UserRole.support_staff,
                        UserRole.admin,
                        UserRole.super_admin,
                        UserRole.theater_admin,
                        UserRole.theater_manager,
                    ]),
                )
                .first()
            )
            if not assignee:
                raise HTTPException(
                    status_code=422,
                    detail="assigned_staff_id must be an active Support Staff, Manager, or Admin user.",
                )
            if (
                assignee.role in (UserRole.theater_admin, UserRole.theater_manager)
                and ticket.theater_id
                and assignee.theater_id != ticket.theater_id
            ):
                raise HTTPException(
                    status_code=403,
                    detail="Cannot assign a ticket to staff belonging to another theater.",
                )
            ticket.assigned_staff_id = assignee.id
    if payload.staff_response is not None:
        ticket.staff_response = payload.staff_response
    if payload.is_ai_reviewed is not None:
        ticket.is_ai_reviewed = payload.is_ai_reviewed

    db.commit()

    if payload.status is not None and payload.status != ticket.status.value:
        try:
            target_status = TicketStatus(payload.status)
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid status '{payload.status}'. Allowed: {[s.value for s in TicketStatus]}",
            ) from exc
        ticket = transition_ticket_status(
            db,
            ticket,
            to_status=target_status,
            staff_user=current_user,
            reason=payload.note,
            staff_response=payload.staff_response,
        )

    db.refresh(ticket)
    return _ticket_to_full_response(ticket, db)


# ──────────────────────────────────────────────────────────────
# WebSocket live staff feed
# ──────────────────────────────────────────────────────────────

@ws_router.websocket("/ws/staff/tickets")
async def staff_tickets_websocket(websocket: WebSocket):
    from app.db.session import SessionLocal
    token = websocket.query_params.get("token")
    if not token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header.split(" ", 1)[1].strip()

    payload = decode_access_token(token) if token else None
    if not payload or not payload.get("sub"):
        await websocket.close(code=1008)
        return

    db = SessionLocal()
    try:
        jti = payload.get("jti")
        if jti and db.query(RevokedToken).filter(RevokedToken.jti == jti).first():
            await websocket.close(code=1008)
            return

        user = db.query(User).filter(User.id == payload["sub"], User.is_active == True).first()
        allowed_ws_roles = (
            UserRole.support_staff,
            UserRole.admin,
            UserRole.super_admin,
            UserRole.theater_admin,
            UserRole.theater_manager,
        )
        if not user or user.role not in allowed_ws_roles:
            await websocket.close(code=1008)
            return
        expected_tv = int(getattr(user, "token_version", 1) or 1)
        token_tv = int(payload.get("tv", 1) or 1)
        if token_tv != expected_tv and not (jti and jti == getattr(user, "grace_jti", None)):
            await websocket.close(code=1008)
            return
        user_name = user.full_name
        user_role = user.role.value
        ws_theater_id = (
            user.theater_id
            if user.role in (UserRole.theater_admin, UserRole.theater_manager)
            else None
        )
    finally:
        db.close()

    await ticket_ws_manager.connect(websocket, theater_id=ws_theater_id)
    try:
        await websocket.send_json({"event": "connected", "user": user_name, "role": user_role})
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ticket_ws_manager.disconnect(websocket)
    except Exception:
        ticket_ws_manager.disconnect(websocket)


# ──────────────────────────────────────────────────────────────
# Admin ML Ops & Rules Management
# ──────────────────────────────────────────────────────────────

@admin_ml_router.get("/model/metrics")
def admin_model_metrics(
    current_user: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    metrics = get_current_metrics()
    feedback_count = db.query(FeedbackLog).count()
    return {
        "model_loaded": is_model_loaded(),
        "active_version": get_model_version(),
        "feedback_log_count": feedback_count,
        "metrics": metrics,
    }


@admin_ml_router.get("/feedback/export")
def admin_export_feedback(
    format: str = Query("csv", pattern=r"^(csv|jsonl)$"),
    current_user: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    rows = db.query(FeedbackLog).order_by(FeedbackLog.created_at.asc()).all()
    if format == "jsonl":
        lines = [
            json.dumps({
                "id": r.id,
                "ticket_id": r.ticket_id,
                "masked_text": r.masked_text,
                "predicted_category": r.predicted_category,
                "confidence": r.confidence,
                "corrected_category": r.corrected_category,
                "staff_id": r.actor_id,
                "staff_name": r.actor_name,
                "reason": r.reason,
                "timestamp": r.created_at.isoformat() if r.created_at else None,
            })
            for r in rows
        ]
        return Response(
            content="\n".join(lines),
            media_type="application/x-ndjson",
            headers={"Content-Disposition": 'attachment; filename="feedback_logs.jsonl"'},
        )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "id", "ticket_id", "masked_text", "predicted_category",
        "confidence", "corrected_category", "staff_id", "staff_name", "reason", "timestamp",
    ])
    def _csv_safe(v):
        s = "" if v is None else str(v)
        return "'" + s if s and s[0] in ("=", "+", "-", "@", "\t", "\r") else s

    for r in rows:
        writer.writerow([
            r.id, r.ticket_id, _csv_safe(r.masked_text or ""), _csv_safe(r.predicted_category or ""),
            r.confidence if r.confidence is not None else "",
            _csv_safe(r.corrected_category), r.actor_id or "", _csv_safe(r.actor_name or ""), _csv_safe(r.reason or ""),
            r.created_at.isoformat() if r.created_at else "",
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="feedback_logs.csv"'},
    )


@admin_ml_router.post("/model/retrain")
def admin_retrain_model(
    current_user: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    """
    Retrain candidate Calibrated LinearSVC combining CSV dataset + FeedbackLog corrections.
    Promotes candidate to active ONLY if held-out accuracy >= active model accuracy.
    """
    feedback_rows = db.query(FeedbackLog).filter(FeedbackLog.masked_text.isnot(None)).all()
    extra_examples = [
        (r.masked_text, r.corrected_category)
        for r in feedback_rows
        if r.masked_text and r.corrected_category
    ]
    result = train_model(extra_examples=extra_examples, promote_if_better=True)
    result["feedback_rows_used"] = len(extra_examples)
    record_activity(
        db,
        actor=current_user,
        action="ml_model.retrained",
        entity_type="ml_model",
        entity_id=result.get("active_version") or "svm",
        summary=f"Triggered ML model retraining ({len(extra_examples)} feedback rows)",
        details={"promoted": result.get("promoted"), "candidate_accuracy": result.get("candidate_accuracy")},
    )
    db.commit()
    return result


@admin_ml_router.get("/rules")
def admin_get_rules(
    current_user: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    rules = load_rules()
    versions = (
        db.query(RulesConfigVersion)
        .order_by(RulesConfigVersion.version_number.desc())
        .limit(20)
        .all()
    )
    return {
        "rules": rules,
        "versions": [
            {
                "id": v.id,
                "version_number": v.version_number,
                "updated_by": v.updated_by_name,
                "note": v.note,
                "created_at": v.created_at,
            }
            for v in versions
        ],
    }


@admin_ml_router.put("/rules")
def admin_update_rules(
    payload: RulesUpdateRequest,
    current_user: User = Depends(require_super_admin),
    db: Session = Depends(get_db),
):
    updates: dict[str, Any] = {}
    if payload.confidence_threshold is not None:
        updates["confidence_threshold"] = float(payload.confidence_threshold)

    for key, patterns in (
        ("safety_patterns", payload.safety_patterns),
        ("ignore_patterns", payload.ignore_patterns),
    ):
        if patterns is not None:
            for pat in patterns:
                try:
                    re.compile(pat)
                except re.error as exc:
                    raise HTTPException(
                        status_code=422,
                        detail=f"Invalid regex in {key}: '{pat}' ({exc})",
                    ) from exc
            updates[key] = patterns

    if payload.priority_sla_hours is not None:
        for prio_key, cfg in payload.priority_sla_hours.items():
            if not isinstance(cfg, dict) or "sla_minutes" not in cfg:
                raise HTTPException(
                    status_code=422,
                    detail=f"Invalid SLA config for '{prio_key}': expected object with 'sla_minutes'.",
                )
            try:
                mins = float(cfg["sla_minutes"])
            except (TypeError, ValueError) as exc:
                raise HTTPException(status_code=422, detail=f"Invalid sla_minutes for '{prio_key}'.") from exc
            if mins <= 0:
                raise HTTPException(status_code=422, detail=f"sla_minutes for '{prio_key}' must be > 0.")
        updates["priority_sla_hours"] = payload.priority_sla_hours

    saved = save_rules(updates)
    db.add(
        RulesConfigVersion(
            version_number=int(saved.get("version", 1)),
            rules_json=saved,
            updated_by=current_user.id,
            updated_by_name=current_user.full_name,
            note=payload.note or "Rules updated via Admin API",
        )
    )
    record_activity(
        db,
        actor=current_user,
        action="rules.updated",
        entity_type="rules_config",
        entity_id=str(saved.get("version", 1)),
        summary=payload.note or f"Updated routing/SLA rules config v{saved.get('version', 1)}",
    )
    db.commit()
    return {"rules": saved}

