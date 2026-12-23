"""
Password hashing and JWT token utilities.
Uses bcrypt (cost factor 12) for passwords and HS256 JWT for access tokens.
Supports verifying legacy passlib sha256_crypt ($5$...) hashes to migrate them
transparently to bcrypt cost 12 on next login.
"""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
from typing import Optional
import uuid

import bcrypt
from jose import JWTError, jwt

from app.core.config import settings

_ITOA64 = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


def _to64(v: int, n: int) -> str:
    out = []
    for _ in range(n):
        out.append(_ITOA64[v & 0x3F])
        v >>= 6
    return "".join(out)


def _verify_legacy_sha256_crypt(password: str, hashed: str) -> bool:
    """Pure-Python verifier for glibc/passlib $5$rounds=...$salt$digest hashes."""
    parts = hashed.split("$")
    if len(parts) not in (4, 5) or parts[1] != "5":
        return False
    rounds = 5000
    if parts[2].startswith("rounds="):
        rounds = max(1000, min(999999999, int(parts[2].split("=", 1)[1])))
        salt = parts[3][:16]
        expected = parts[4]
    else:
        salt = parts[2][:16]
        expected = parts[3]

    pw_b = password.encode("utf-8")
    salt_b = salt.encode("utf-8")

    b_sum = hashlib.sha256(pw_b + salt_b + pw_b).digest()
    a_ctx = hashlib.sha256(pw_b + salt_b)
    pw_len = len(pw_b)
    for i in range(pw_len // 32):
        a_ctx.update(b_sum)
    a_ctx.update(b_sum[: pw_len % 32])
    n = pw_len
    while n > 0:
        a_ctx.update(b_sum if (n & 1) else pw_b)
        n >>= 1
    a_res = a_ctx.digest()

    dp_ctx = hashlib.sha256()
    for _ in range(pw_len):
        dp_ctx.update(pw_b)
    p_bytes = (dp_ctx.digest() * ((pw_len + 31) // 32))[:pw_len]

    ds_ctx = hashlib.sha256()
    for _ in range(16 + a_res[0]):
        ds_ctx.update(salt_b)
    s_bytes = (ds_ctx.digest() * ((len(salt_b) + 31) // 32))[: len(salt_b)]

    c = a_res
    for r in range(rounds):
        c_ctx = hashlib.sha256()
        c_ctx.update(p_bytes if (r & 1) else c)
        if r % 3:
            c_ctx.update(s_bytes)
        if r % 7:
            c_ctx.update(p_bytes)
        c_ctx.update(c if (r & 1) else p_bytes)
        c = c_ctx.digest()

    idx_groups = [
        (0, 10, 20), (21, 1, 11), (12, 22, 2), (3, 13, 23),
        (24, 4, 14), (15, 25, 5), (6, 16, 26), (27, 7, 17),
        (18, 28, 8), (9, 19, 29),
    ]
    encoded = "".join(
        _to64((c[a] << 16) | (c[b] << 8) | c[d], 4) for a, b, d in idx_groups
    ) + _to64((c[31] << 8) | c[30], 3)
    return hmac.compare_digest(encoded, expected)


def hash_password(plain_password: str) -> str:
    """Hash a plain-text password using bcrypt with configured cost factor (12)."""
    salt = bcrypt.gensalt(rounds=settings.BCRYPT_ROUNDS)
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def needs_rehash(hashed_password: str) -> bool:
    """Return True if hash is not bcrypt with configured rounds (e.g. legacy $5$ hash)."""
    prefix = f"$2b${settings.BCRYPT_ROUNDS:02d}$"
    return not hashed_password.startswith(prefix)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plain-text password against bcrypt or legacy sha256_crypt hash."""
    if not plain_password or not hashed_password:
        return False
    if hashed_password.startswith("$5$"):
        return _verify_legacy_sha256_crypt(plain_password, hashed_password)
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """Create a signed JWT access token with expiry and unique jti claim."""
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "jti": str(uuid.uuid4())})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_access_token(token: str) -> Optional[dict]:
    """Decode and validate a JWT access token."""
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError:
        return None
