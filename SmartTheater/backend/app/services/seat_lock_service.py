"""
Redis-backed temporary seat hold service.

Key format:
    lock:show:{show_id}:seat:{seat_no}  (value = user_or_session_id, TTL = 600s)

Guarantees:
- Atomic SET ... NX EX 600 per seat
- All-or-nothing multi-seat acquisition with Lua compare-and-delete rollback
- Owner-checked release via Lua compare-and-delete
- Raises RedisUnavailableError (HTTP 503) if Redis is unreachable (never falls back to DB-only)
- Expiry reconciliation resets Locked_Temporary / Booking_Pending ShowSeats with no live Redis key
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from typing import Iterable, Optional

import redis
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.models.theater import ShowSeat, ShowSeatStatus

logger = logging.getLogger(__name__)

DEFAULT_LOCK_TTL_SECONDS = settings.SEAT_LOCK_TTL_SECONDS or 600

# Lua compare-and-delete: deletes each key ONLY if its stored owner matches ARGV[1]
_COMPARE_AND_DELETE_LUA = """
local deleted = 0
for i = 1, #KEYS do
    local current = redis.call('GET', KEYS[i])
    if current == ARGV[1] then
        redis.call('DEL', KEYS[i])
        deleted = deleted + 1
    end
end
return deleted
"""

_redis_client: Optional[redis.Redis] = None


class RedisUnavailableError(RuntimeError):
    """Raised when Redis cannot be reached for seat locking."""


def get_redis_client() -> redis.Redis:
    """Return singleton Redis client configured via settings.REDIS_URL."""
    global _redis_client
    if _redis_client is None:
        if not settings.REDIS_URL:
            raise RedisUnavailableError("REDIS_URL is not configured.")
        _redis_client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    return _redis_client


def set_redis_client(client: Optional[redis.Redis]) -> None:
    """Override the Redis client (for unit tests)."""
    global _redis_client
    _redis_client = client


def lock_key(show_id: str, seat_no: str) -> str:
    """Return canonical Redis key lock:show:{show_id}:seat:{seat_no}."""
    return f"lock:show:{show_id}:seat:{seat_no}"


def acquire_seat_locks(
    show_id: str,
    seat_labels: Iterable[str],
    owner_id: str,
    ttl_seconds: int = DEFAULT_LOCK_TTL_SECONDS,
) -> tuple[bool, list[str], datetime]:
    """
    All-or-nothing lock acquisition using `SET key owner_id NX EX ttl` per seat.

    Returns:
        (acquired: bool, unavailable_seat_labels: list[str], expires_at: datetime)
    Raises:
        RedisUnavailableError if Redis is unreachable.
    """
    unique_labels = list(dict.fromkeys(seat_labels))
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
    if not unique_labels:
        return True, [], expires_at

    try:
        client = get_redis_client()
        newly_acquired_keys: list[str] = []
        unavailable: list[str] = []

        for seat_no in unique_labels:
            key = lock_key(show_id, seat_no)
            ok = client.set(key, owner_id, nx=True, ex=ttl_seconds)
            if ok:
                newly_acquired_keys.append(key)
            else:
                current_owner = client.get(key)
                if current_owner == owner_id:
                    # Same owner refreshes TTL
                    client.set(key, owner_id, ex=ttl_seconds)
                else:
                    unavailable.append(seat_no)

        if unavailable:
            if newly_acquired_keys:
                client.eval(_COMPARE_AND_DELETE_LUA, len(newly_acquired_keys), *newly_acquired_keys, owner_id)
            return False, unavailable, expires_at

        return True, [], expires_at
    except RedisUnavailableError:
        raise
    except Exception as exc:
        logger.error("Redis unavailable during seat lock acquisition: %s", exc)
        raise RedisUnavailableError("Seat locking service (Redis) is currently unavailable.") from exc


def release_seat_locks(
    show_id: str,
    seat_labels: Iterable[str],
    owner_id: Optional[str] = None,
) -> int:
    """Release Redis holds for seat_labels (with Lua owner check when owner_id is given)."""
    keys = [lock_key(show_id, s) for s in dict.fromkeys(seat_labels)]
    if not keys:
        return 0
    try:
        client = get_redis_client()
        if owner_id is not None:
            return int(client.eval(_COMPARE_AND_DELETE_LUA, len(keys), *keys, owner_id))
        return int(client.delete(*keys))
    except RedisUnavailableError:
        raise
    except Exception as exc:
        logger.error("Redis unavailable during seat lock release: %s", exc)
        raise RedisUnavailableError("Seat locking service (Redis) is currently unavailable.") from exc


def get_locked_seat_labels(show_id: str) -> dict[str, str]:
    """Return {seat_label: owner_id} for all active Redis holds on a show."""
    try:
        client = get_redis_client()
        prefix = f"lock:show:{show_id}:seat:"
        keys = list(client.scan_iter(match=f"{prefix}*"))
        if not keys:
            return {}
        values = client.mget(keys)
        locked: dict[str, str] = {}
        for key, val in zip(keys, values):
            if val is not None:
                seat_no = key[len(prefix):]
                locked[seat_no] = val
        return locked
    except RedisUnavailableError:
        return {}
    except Exception as exc:
        logger.warning("Failed reading Redis locks for show %s: %s", show_id, exc)
        return {}


def list_owner_locked_seats(show_id: str, owner_id: str) -> list[str]:
    """Return seat_labels currently locked by owner_id for show_id."""
    locked = get_locked_seat_labels(show_id)
    return [seat_no for seat_no, holder in locked.items() if holder == owner_id]


def reconcile_expired_show_seats(db: Session, show_id: Optional[str] = None) -> int:
    """
    Reset any Locked_Temporary or Booking_Pending ShowSeat whose Redis lock has expired
    back to Available. Returns count of reconciled rows.
    """
    try:
        client = get_redis_client()
        client.ping()
    except Exception:
        # Never wipe DB state if Redis itself cannot be reached
        return 0

    q = (
        db.query(ShowSeat)
        .options(joinedload(ShowSeat.seat))
        .filter(
            ShowSeat.status.in_([
                ShowSeatStatus.locked_temporary,
                ShowSeatStatus.booking_pending,
            ])
        )
    )
    if show_id is not None:
        q = q.filter(ShowSeat.show_id == show_id)

    candidates = q.all()
    if not candidates:
        return 0

    by_show: dict[str, list[ShowSeat]] = {}
    for ss in candidates:
        by_show.setdefault(ss.show_id, []).append(ss)

    reset_pairs: set[tuple[str, str]] = set()
    reset_count = 0
    for sid, rows in by_show.items():
        active_locks = get_locked_seat_labels(sid)
        for ss in rows:
            if ss.seat.seat_label not in active_locks:
                ss.status = ShowSeatStatus.available
                reset_pairs.add((ss.show_id, ss.seat_id))
                reset_count += 1

    if reset_pairs:
        from app.models.booking import Booking, BookingItem, BookingStatus
        from sqlalchemy import tuple_
        pending_bookings = (
            db.query(Booking)
            .join(BookingItem, BookingItem.booking_id == Booking.id)
            .filter(
                Booking.status == BookingStatus.pending,
                tuple_(BookingItem.show_id, BookingItem.seat_id).in_(list(reset_pairs)),
            )
            .distinct()
            .all()
        )
        for bk in pending_bookings:
            bk.status = BookingStatus.expired
            if bk.discount_code_id:
                from app.models.booking import DiscountCode
                dc = db.query(DiscountCode).filter(DiscountCode.id == bk.discount_code_id).first()
                if dc and dc.times_used > 0:
                    dc.times_used -= 1
        db.commit()
    return reset_count


def is_redis_healthy() -> bool:
    """Return True if Redis responds to PING."""
    try:
        return bool(get_redis_client().ping())
    except Exception as exc:
        logger.warning("Redis health check failed: %s", exc)
        return False
