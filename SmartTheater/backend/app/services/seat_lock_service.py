"""
Redis-backed temporary seat hold service.
Replaces database ShowSeat.locked_until polling with atomic TTL keys in Redis.
"""

from __future__ import annotations

import logging
from typing import Iterable, Optional

import redis

from app.core.config import settings

logger = logging.getLogger(__name__)

DEFAULT_LOCK_TTL_SECONDS = 600  # 10-minute checkout hold

_ACQUIRE_LUA = """
for i = 1, #KEYS do
    local current = redis.call('GET', KEYS[i])
    if current and current ~= ARGV[1] then
        return 0
    end
end
for i = 1, #KEYS do
    redis.call('SET', KEYS[i], ARGV[1], 'EX', tonumber(ARGV[2]))
end
return 1
"""

_RELEASE_IF_OWNER_LUA = """
local released = 0
for i = 1, #KEYS do
    local current = redis.call('GET', KEYS[i])
    if current == ARGV[1] then
        redis.call('DEL', KEYS[i])
        released = released + 1
    end
end
return released
"""

_redis_client: Optional[redis.Redis] = None


def get_redis_client() -> redis.Redis:
    """Return singleton Redis client configured via settings.REDIS_URL."""
    global _redis_client
    if _redis_client is None:
        if not settings.REDIS_URL:
            raise RuntimeError("REDIS_URL is not configured.")
        _redis_client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    return _redis_client


def set_redis_client(client: Optional[redis.Redis]) -> None:
    """Override the Redis client (primarily for unit tests)."""
    global _redis_client
    _redis_client = client


def _lock_key(show_id: str, seat_id: str) -> str:
    return f"seat_lock:{show_id}:{seat_id}"


def acquire_seat_locks(
    show_id: str,
    seat_ids: Iterable[str],
    user_id: str,
    ttl_seconds: int = DEFAULT_LOCK_TTL_SECONDS,
) -> bool:
    """
    Atomically lock all seat_ids for show_id under user_id with a Redis TTL.
    Returns True if all locks were acquired (or refreshed for same user_id), False otherwise.
    """
    keys = [_lock_key(show_id, sid) for sid in dict.fromkeys(seat_ids)]
    if not keys:
        return True
    client = get_redis_client()
    result = client.eval(_ACQUIRE_LUA, len(keys), *keys, user_id, str(ttl_seconds))
    return bool(result == 1)


def release_seat_locks(
    show_id: str,
    seat_ids: Iterable[str],
    user_id: Optional[str] = None,
) -> int:
    """Release Redis holds for the specified seats (if owned by user_id when provided)."""
    keys = [_lock_key(show_id, sid) for sid in dict.fromkeys(seat_ids)]
    if not keys:
        return 0
    client = get_redis_client()
    if user_id is not None:
        return int(client.eval(_RELEASE_IF_OWNER_LUA, len(keys), *keys, user_id))
    return int(client.delete(*keys))


def get_locked_seat_ids(show_id: str) -> dict[str, str]:
    """Return {seat_id: holder_user_id} for all active Redis holds on a show."""
    client = get_redis_client()
    prefix = f"seat_lock:{show_id}:"
    keys = list(client.scan_iter(match=f"{prefix}*"))
    if not keys:
        return {}
    values = client.mget(keys)
    locked: dict[str, str] = {}
    for key, val in zip(keys, values):
        if val is not None:
            seat_id = key[len(prefix):]
            locked[seat_id] = val
    return locked


def is_redis_healthy() -> bool:
    """Return True if Redis responds to PING."""
    try:
        return bool(get_redis_client().ping())
    except Exception as exc:
        logger.warning("Redis health check failed: %s", exc)
        return False

