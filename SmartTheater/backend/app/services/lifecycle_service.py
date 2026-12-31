"""
Show lifecycle automation, configurable theater policies, and blackout enforcement helpers.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import uuid

from fastapi import HTTPException
from sqlalchemy.orm import Session, joinedload

from app.models.theater import Show
from app.models.theater_ops import TheaterBlackout, TheaterPolicy

IST = ZoneInfo("Asia/Kolkata")


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def get_theater_policy_dict(db: Session, theater_id: str | None) -> dict:
    """Return effective policy for a theater (defaults if no custom row exists yet)."""
    defaults = {
        "theater_id": theater_id,
        "cancellation_enabled": True,
        "cancellation_cutoff_hours": 2,
        "refund_percent_before_cutoff": 100.0,
        "reschedule_enabled": True,
        "reschedule_cutoff_hours": 4,
        "reschedule_fee": 0.0,
        "max_seats_per_booking": 10,
        "convenience_fee": 40.0,
        "gst_rate": 0.18,
    }
    if not theater_id:
        return defaults
    row = db.query(TheaterPolicy).filter(TheaterPolicy.theater_id == theater_id).first()
    if not row:
        return defaults
    return {
        "theater_id": row.theater_id,
        "cancellation_enabled": bool(row.cancellation_enabled),
        "cancellation_cutoff_hours": int(row.cancellation_cutoff_hours),
        "refund_percent_before_cutoff": float(row.refund_percent_before_cutoff),
        "reschedule_enabled": bool(row.reschedule_enabled),
        "reschedule_cutoff_hours": int(row.reschedule_cutoff_hours),
        "reschedule_fee": float(row.reschedule_fee),
        "max_seats_per_booking": int(row.max_seats_per_booking),
        "convenience_fee": float(row.convenience_fee),
        "gst_rate": float(row.gst_rate),
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def get_or_create_theater_policy(db: Session, theater_id: str) -> TheaterPolicy:
    row = db.query(TheaterPolicy).filter(TheaterPolicy.theater_id == theater_id).first()
    if row:
        return row
    row = TheaterPolicy(id=str(uuid.uuid4()), theater_id=theater_id)
    db.add(row)
    db.flush()
    return row


def assert_no_blackout(
    db: Session,
    *,
    theater_id: str,
    screen_id: str,
    show_datetime: datetime,
) -> None:
    """Reject show scheduling on a theater holiday or screen maintenance blackout date (IST)."""
    show_date_ist = _ensure_utc(show_datetime).astimezone(IST).date()
    conflict = (
        db.query(TheaterBlackout)
        .filter(
            TheaterBlackout.theater_id == theater_id,
            TheaterBlackout.is_active == True,
            TheaterBlackout.start_date <= show_date_ist,
            TheaterBlackout.end_date >= show_date_ist,
            (TheaterBlackout.screen_id.is_(None)) | (TheaterBlackout.screen_id == screen_id),
        )
        .first()
    )
    if conflict:
        scope = "whole theater" if conflict.screen_id is None else "this screen"
        raise HTTPException(
            status_code=409,
            detail=(
                f"Cannot schedule show on {show_date_ist.isoformat()}: {scope} is blocked "
                f"for '{conflict.title}' ({conflict.blackout_type}: "
                f"{conflict.start_date.isoformat()} to {conflict.end_date.isoformat()})."
            ),
        )


def sweep_show_lifecycle(db: Session) -> dict:
    """
    Automatically advance show statuses:
    - Scheduled -> Active when booking_open_at has passed (or immediately if unset and future)
    - Active / Scheduled -> Completed once show_datetime + duration + buffer_minutes has passed
    Never alters Cancelled shows.
    """
    now = datetime.now(timezone.utc)
    shows = (
        db.query(Show)
        .options(joinedload(Show.movie))
        .filter(Show.show_status.in_(["Scheduled", "Active"]))
        .all()
    )
    activated = 0
    completed = 0
    for sh in shows:
        start_dt = _ensure_utc(sh.show_datetime)
        dur = sh.movie.duration_minutes if sh.movie else 120
        buf = int(getattr(sh, "buffer_minutes", 15) or 0)
        end_dt = start_dt + timedelta(minutes=dur + max(0, buf))

        if now >= end_dt:
            if sh.show_status != "Completed":
                sh.show_status = "Completed"
                completed += 1
        elif sh.show_status == "Scheduled":
            if sh.booking_open_at is None or now >= _ensure_utc(sh.booking_open_at):
                sh.show_status = "Active"
                activated += 1

    if activated or completed:
        db.commit()
    return {"activated": activated, "completed": completed, "checked": len(shows)}
