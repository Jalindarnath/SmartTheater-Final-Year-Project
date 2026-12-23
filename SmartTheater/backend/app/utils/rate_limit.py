"""
Redis-backed sliding/fixed-window rate limiter with thread-safe in-memory fallback.
Returns HTTP 429 RATE_LIMITED with Retry-After header when threshold is exceeded.
"""

from __future__ import annotations

import threading
import time
from typing import Callable, Optional

from fastapi import HTTPException, Request

from app.core.config import settings
from app.services import seat_lock_service

_mem_lock = threading.Lock()
_mem_buckets: dict[str, tuple[int, float]] = {}


def reset_rate_limits() -> None:
    """Clear in-memory rate limit buckets (used in tests)."""
    with _mem_lock:
        _mem_buckets.clear()


def _hit_memory(key: str, window_seconds: int) -> tuple[int, int]:
    now = time.monotonic()
    with _mem_lock:
        count, expires_at = _mem_buckets.get(key, (0, now + window_seconds))
        if now >= expires_at:
            count = 0
            expires_at = now + window_seconds
        count += 1
        _mem_buckets[key] = (count, expires_at)
        retry_after = max(1, int(round(expires_at - now)))
        return count, retry_after


def _hit_redis_or_memory(key: str, window_seconds: int) -> tuple[int, int]:
    try:
        r = seat_lock_service.get_redis_client()
        if hasattr(r, "incr") and hasattr(r, "expire"):
            count = int(r.incr(key))
            if count == 1:
                r.expire(key, window_seconds)
            ttl = int(r.ttl(key)) if hasattr(r, "ttl") else window_seconds
            return count, max(1, ttl if ttl > 0 else window_seconds)
    except Exception:
        pass
    return _hit_memory(key, window_seconds)


def enforce_rate_limit(
    *,
    scope: str,
    limit: int,
    window_seconds: int,
    identifier: str,
) -> None:
    if not getattr(settings, "RATE_LIMIT_ENABLED", True):
        return
    key = f"rl:{scope}:{identifier}"
    count, retry_after = _hit_redis_or_memory(key, window_seconds)
    if count > limit:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "RATE_LIMITED",
                "message": f"Too many requests for {scope}. Try again in {retry_after}s.",
                "details": {"scope": scope, "limit": limit, "retry_after": retry_after},
            },
            headers={"Retry-After": str(retry_after)},
        )


def rate_limit_dependency(
    scope: str,
    limit_getter: Callable[[], int],
    window_seconds: int = 60,
):
    """Build a FastAPI dependency that enforces per-IP rate limiting cleanly."""

    def _dep(request: Request) -> None:
        if request.headers.get("X-Bypass-Test-RateLimit") == "true" and settings.TESTING:
            return
        client_host = request.client.host if request.client else "unknown"
        trust_proxy = bool(getattr(settings, "TRUST_PROXY_HEADERS", False))
        forwarded = request.headers.get("X-Forwarded-For", "").split(",")[0].strip() if trust_proxy else ""
        ident = forwarded or client_host or "unknown"
        enforce_rate_limit(
            scope=scope,
            limit=limit_getter(),
            window_seconds=window_seconds,
            identifier=ident,
        )

    return _dep

