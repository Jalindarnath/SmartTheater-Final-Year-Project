"""
Show/seat routes: seat availability and Redis-backed temporary seat locks.
"""

from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_user
from app.db.session import get_db
from app.models.theater import Show, ShowSeat, ShowSeatStatus, Seat
from app.models.user import User
from app.schemas import SeatResponse, SeatLockRequest, SeatLockResponse
from app.services import seat_lock_service

router = APIRouter(prefix="/shows", tags=["Shows & Seats"])


@router.get("/{show_id}/seats", response_model=List[SeatResponse])
def get_show_seats(show_id: str, db: Session = Depends(get_db)):
    """
    Return all seats for a show combining PostgreSQL ShowSeat status with
    active temporary checkout holds in Redis.
    """
    show = db.query(Show).filter(Show.id == show_id, Show.is_active == True).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")

    show_seats = (
        db.query(ShowSeat)
        .options(joinedload(ShowSeat.seat))
        .filter(ShowSeat.show_id == show_id)
        .all()
    )

    redis_locks = seat_lock_service.get_locked_seat_ids(show_id)

    results = []
    for ss in show_seats:
        seat: Seat = ss.seat
        effective_status = ss.status.value
        if ss.status == ShowSeatStatus.available and seat.id in redis_locks:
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


@router.post("/{show_id}/seats/lock", response_model=SeatLockResponse)
def lock_show_seats(
    show_id: str,
    payload: SeatLockRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Acquire a 10-minute Redis hold on available seats for checkout."""
    show = db.query(Show).filter(Show.id == show_id, Show.is_active == True).first()
    if not show:
        raise HTTPException(status_code=404, detail="Show not found.")

    seat_ids = list(dict.fromkeys(payload.seat_ids))
    show_seats = (
        db.query(ShowSeat)
        .filter(ShowSeat.show_id == show_id, ShowSeat.seat_id.in_(seat_ids))
        .all()
    )
    if len(show_seats) != len(seat_ids):
        raise HTTPException(status_code=400, detail="One or more seat IDs are invalid for this show.")
    if any(ss.status != ShowSeatStatus.available for ss in show_seats):
        raise HTTPException(status_code=409, detail="One or more seats are already booked or blocked.")

    acquired = seat_lock_service.acquire_seat_locks(show_id, seat_ids, current_user.id)
    if not acquired:
        raise HTTPException(status_code=409, detail="One or more seats are currently held by another user.")

    return SeatLockResponse(
        show_id=show_id,
        seat_ids=seat_ids,
        ttl_seconds=seat_lock_service.DEFAULT_LOCK_TTL_SECONDS,
        status=ShowSeatStatus.locked_temporary.value,
    )


@router.post("/{show_id}/seats/unlock", response_model=SeatLockResponse)
def unlock_show_seats(
    show_id: str,
    payload: SeatLockRequest,
    current_user: User = Depends(get_current_user),
):
    """Release Redis holds owned by the current user."""
    seat_ids = list(dict.fromkeys(payload.seat_ids))
    seat_lock_service.release_seat_locks(show_id, seat_ids, user_id=current_user.id)
    return SeatLockResponse(
        show_id=show_id,
        seat_ids=seat_ids,
        ttl_seconds=0,
        status=ShowSeatStatus.available.value,
    )
