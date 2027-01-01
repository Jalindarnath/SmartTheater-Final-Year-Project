"""
Show/seat routes: seat availability and atomic Redis-backed temporary seat locks.
"""

from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_user
from app.core.config import settings
from app.db.session import get_db
from app.models.theater import Seat, Show, ShowSeat, ShowSeatStatus
from app.models.user import User
from app.schemas import SeatLockRequest, SeatLockResponse, SeatResponse, SeatUnlockRequest
from app.services import seat_lock_service
from app.utils.rate_limit import rate_limit_dependency


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

router = APIRouter(prefix="/shows", tags=["Shows & Seats"])


@router.get("/{show_id}/seats", response_model=List[SeatResponse])
def get_show_seats(show_id: str, db: Session = Depends(get_db)):
    """
    Reconcile expired Redis locks and return all seats for a show with their
    canonical SRS status (Available, Locked_Temporary, Booking_Pending, Booked, Maintenance_Blocked).
    """
    show = db.query(Show).filter(Show.id == show_id, Show.is_active == True).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")

    seat_lock_service.reconcile_expired_show_seats(db, show_id=show_id)

    show_seats = (
        db.query(ShowSeat)
        .options(joinedload(ShowSeat.seat))
        .filter(ShowSeat.show_id == show_id)
        .all()
    )
    redis_locks = seat_lock_service.get_locked_seat_labels(show_id)

    results = []
    for ss in show_seats:
        seat: Seat = ss.seat
        effective_status = ss.status.value
        if ss.status == ShowSeatStatus.available and seat.seat_label in redis_locks:
            effective_status = ShowSeatStatus.locked_temporary.value

        results.append(SeatResponse(
            id=seat.id,
            seat_label=seat.seat_label,
            row_label=seat.row_label,
            col_number=seat.col_number,
            seat_type=seat.seat_type.value,
            is_accessible=seat.is_accessible,
            status=effective_status,
            price=ss.price,
        ))

    results.sort(key=lambda s: (s.row_label, s.col_number))
    return results


def _lock_seats_impl(
    show_id: str,
    payload: SeatLockRequest,
    current_user: User,
    db: Session,
) -> SeatLockResponse:
    show = db.query(Show).filter(Show.id == show_id, Show.is_active == True).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")
    if getattr(show, "show_status", "Active") in ("Cancelled", "Completed"):
        raise HTTPException(
            status_code=409,
            detail=f"Seat booking is closed: show status is '{show.show_status}'.",
        )
    now_utc = datetime.now(timezone.utc)
    if show.booking_open_at and now_utc < _ensure_utc(show.booking_open_at):
        raise HTTPException(status_code=409, detail="Booking window for this show has not opened yet.")
    if show.booking_close_at and now_utc > _ensure_utc(show.booking_close_at):
        raise HTTPException(status_code=409, detail="Booking window for this show has closed.")

    # Reconcile expired Redis holds before checking DB availability
    seat_lock_service.reconcile_expired_show_seats(db, show_id=show_id)

    seat_ids = list(dict.fromkeys(payload.seat_ids))
    show_seats = (
        db.query(ShowSeat)
        .options(joinedload(ShowSeat.seat))
        .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id.in_(seat_ids))
        .all()
    )
    if len(show_seats) != len(seat_ids):
        raise HTTPException(status_code=400, detail="One or more seat IDs are invalid for this show.")

    # Allow same owner to re-lock their own Locked_Temporary seats; reject anything else not Available
    try:
        active_locks = seat_lock_service.get_locked_seat_labels(show_id)
    except seat_lock_service.RedisUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    not_available = []
    for ss in show_seats:
        if ss.status == ShowSeatStatus.available:
            continue
        if (
            ss.status == ShowSeatStatus.locked_temporary
            and active_locks.get(ss.seat.seat_label) == current_user.id
        ):
            continue
        not_available.append(ss.seat.seat_label)

    if not_available:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "One or more seats are not available.",
                "unavailable_seats": not_available,
            },
        )

    by_id = {ss.seat_id: ss for ss in show_seats}
    ordered_labels = [by_id[sid].seat.seat_label for sid in seat_ids]

    try:
        acquired, unavailable_labels, expires_at = seat_lock_service.acquire_seat_locks(
            show_id=show_id,
            seat_labels=ordered_labels,
            owner_id=current_user.id,
        )
    except seat_lock_service.RedisUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not acquired:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "One or more seats are currently locked by another user.",
                "unavailable_seats": unavailable_labels,
            },
        )

    for ss in show_seats:
        ss.status = ShowSeatStatus.locked_temporary
    db.commit()

    return SeatLockResponse(
        show_id=show_id,
        seat_ids=seat_ids,
        seat_labels=ordered_labels,
        ttl_seconds=seat_lock_service.DEFAULT_LOCK_TTL_SECONDS,
        expires_at=expires_at,
        status=ShowSeatStatus.locked_temporary.value,
    )


@router.post(
    "/{show_id}/seat-locks",
    response_model=SeatLockResponse,
    dependencies=[Depends(rate_limit_dependency("seat_lock", lambda: settings.RATELIMIT_SEAT_LOCK_PER_MIN, 60))],
)
def acquire_show_seat_locks(
    show_id: str,
    payload: SeatLockRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Acquire atomic all-or-nothing 10-minute Redis seat locks (key: lock:show:{id}:seat:{no})."""
    return _lock_seats_impl(show_id, payload, current_user, db)


@router.post(
    "/{show_id}/seats/lock",
    response_model=SeatLockResponse,
    dependencies=[Depends(rate_limit_dependency("seat_lock", lambda: settings.RATELIMIT_SEAT_LOCK_PER_MIN, 60))],
)
def acquire_show_seat_locks_alias(
    show_id: str,
    payload: SeatLockRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Compatibility alias for POST /shows/{show_id}/seat-locks."""
    return _lock_seats_impl(show_id, payload, current_user, db)


def _unlock_seats_impl(
    show_id: str,
    payload: Optional[SeatUnlockRequest],
    current_user: User,
    db: Session,
) -> SeatLockResponse:
    show = db.query(Show).filter(Show.id == show_id, Show.is_active == True).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")

    if payload and payload.seat_ids:
        seat_ids = list(dict.fromkeys(payload.seat_ids))
        show_seats = (
            db.query(ShowSeat)
            .options(joinedload(ShowSeat.seat))
            .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id.in_(seat_ids))
            .all()
        )
        labels = [ss.seat.seat_label for ss in show_seats]
    else:
        labels = seat_lock_service.list_owner_locked_seats(show_id, current_user.id)
        show_seats = (
            db.query(ShowSeat)
            .options(joinedload(ShowSeat.seat))
            .join(Seat, Seat.id == ShowSeat.seat_id)
            .filter(ShowSeat.show_id == show_id, Seat.seat_label.in_(labels))
            .all()
        ) if labels else []
        seat_ids = [ss.seat_id for ss in show_seats]

    try:
        active_before = seat_lock_service.get_locked_seat_labels(show_id)
        seat_lock_service.release_seat_locks(show_id, labels, owner_id=current_user.id)
    except seat_lock_service.RedisUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    released_ids = []
    released_labels = []
    for ss in show_seats:
        if active_before.get(ss.seat.seat_label) == current_user.id:
            if ss.status == ShowSeatStatus.locked_temporary:
                ss.status = ShowSeatStatus.available
            released_ids.append(ss.seat_id)
            released_labels.append(ss.seat.seat_label)
    db.commit()

    return SeatLockResponse(
        show_id=show_id,
        seat_ids=released_ids,
        seat_labels=released_labels,
        ttl_seconds=0,
        expires_at=None,
        status=ShowSeatStatus.available.value,
    )


@router.delete("/{show_id}/seat-locks", response_model=SeatLockResponse)
def release_show_seat_locks(
    show_id: str,
    payload: Optional[SeatUnlockRequest] = Body(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Release caller's Redis seat locks (owner-checked) and reset ShowSeats to Available."""
    return _unlock_seats_impl(show_id, payload, current_user, db)


@router.post("/{show_id}/seats/unlock", response_model=SeatLockResponse)
def release_show_seat_locks_alias(
    show_id: str,
    payload: Optional[SeatUnlockRequest] = Body(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Compatibility alias for DELETE /shows/{show_id}/seat-locks."""
    return _unlock_seats_impl(show_id, payload, current_user, db)
