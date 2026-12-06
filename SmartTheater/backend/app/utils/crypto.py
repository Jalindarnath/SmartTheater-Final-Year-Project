"""
At-rest symmetric encryption (Fernet / AES-128-CBC + HMAC-SHA256) for sensitive ticket raw_text.
"""

from __future__ import annotations

import base64
import hashlib
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings

_PREFIX = "enc:v1:"


def _get_fernet() -> Fernet:
    raw_key = getattr(settings, "TICKET_ENCRYPTION_KEY", "").strip()
    if raw_key:
        return Fernet(raw_key.encode("utf-8"))
    # Deterministic dev/test fallback derived from SECRET_KEY
    digest = hashlib.sha256(settings.SECRET_KEY.encode("utf-8")).digest()
    derived = base64.urlsafe_b64encode(digest)
    return Fernet(derived)


def encrypt_text(plaintext: Optional[str]) -> Optional[str]:
    if plaintext is None:
        return None
    if plaintext.startswith(_PREFIX):
        return plaintext
    token = _get_fernet().encrypt(plaintext.encode("utf-8")).decode("ascii")
    return f"{_PREFIX}{token}"


def decrypt_text(stored: Optional[str]) -> Optional[str]:
    if stored is None:
        return None
    if not stored.startswith(_PREFIX):
        return stored
    token = stored[len(_PREFIX) :].encode("ascii")
    try:
        return _get_fernet().decrypt(token).decode("utf-8")
    except InvalidToken:
        return "[UNDECRYPTABLE]"

