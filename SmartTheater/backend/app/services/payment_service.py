"""
Payment provider service supporting Razorpay live/test API and an identical mock provider
when MOCK_PAYMENTS=true and Razorpay keys are absent.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import urllib.request
import uuid

from app.core.config import settings

_MOCK_KEY_ID = "rzp_test_mock_key"
_MOCK_KEY_SECRET = "mock_razorpay_secret"
_MOCK_WEBHOOK_SECRET = "mock_webhook_secret"


class PaymentProviderError(RuntimeError):
    """Raised when the payment provider cannot process a request."""


def _using_mock() -> bool:
    """Force mock provider whenever MOCK_PAYMENTS=true, even if Razorpay keys exist in env."""
    if settings.MOCK_PAYMENTS:
        return True
    has_keys = bool(settings.RAZORPAY_KEY_ID.strip() and settings.RAZORPAY_KEY_SECRET.strip())
    if has_keys:
        return False
    raise PaymentProviderError("Razorpay keys are not configured and MOCK_PAYMENTS is disabled.")


def get_key_id() -> str | None:
    return None if _using_mock() else settings.RAZORPAY_KEY_ID


def get_key_secret() -> str:
    return _MOCK_KEY_SECRET if _using_mock() else settings.RAZORPAY_KEY_SECRET


def get_webhook_secret() -> str:
    if settings.RAZORPAY_WEBHOOK_SECRET.strip():
        return settings.RAZORPAY_WEBHOOK_SECRET
    if settings.MOCK_PAYMENTS:
        return _MOCK_WEBHOOK_SECRET
    raise PaymentProviderError("RAZORPAY_WEBHOOK_SECRET is not configured.")


def create_order(*, amount_inr: float, receipt: str, currency: str = "INR") -> dict:
    """Create a Razorpay order (or mock order with identical shape)."""
    amount_paise = int(round(amount_inr * 100))
    if _using_mock():
        return {
            "id": f"order_mock_{uuid.uuid4().hex[:12]}",
            "amount": amount_paise,
            "currency": currency,
            "receipt": receipt,
            "payment_mode": "mock",
            "key_id": None,
            "is_mock": True,
        }

    payload = json.dumps({"amount": amount_paise, "currency": currency, "receipt": receipt}).encode("utf-8")
    creds = base64.b64encode(f"{settings.RAZORPAY_KEY_ID}:{settings.RAZORPAY_KEY_SECRET}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        "https://api.razorpay.com/v1/orders",
        data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Basic {creds}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            data["payment_mode"] = "razorpay"
            data["key_id"] = settings.RAZORPAY_KEY_ID
            data["is_mock"] = False
            return data
    except Exception as exc:
        raise PaymentProviderError(f"Failed creating Razorpay order: {exc}") from exc


def verify_payment_signature(razorpay_order_id: str, razorpay_payment_id: str, signature: str) -> bool:
    """Verify Razorpay Checkout HMAC-SHA256 signature."""
    secret = get_key_secret()
    expected = hmac.new(
        secret.encode("utf-8"),
        f"{razorpay_order_id}|{razorpay_payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, signature)


def verify_webhook_signature(raw_body: bytes, signature: str) -> bool:
    """Verify Razorpay webhook HMAC-SHA256 signature against raw payload bytes."""
    if not signature:
        return False
    secret = get_webhook_secret()
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def issue_refund(*, razorpay_payment_id: str, amount_inr: float) -> dict:
    """Issue a Razorpay refund (or mock refund with identical shape)."""
    amount_paise = int(round(amount_inr * 100))
    if _using_mock() or razorpay_payment_id.startswith(("SIM-", "pay_mock_", "pay_")):
        if _using_mock():
            return {
                "id": f"rfnd_mock_{uuid.uuid4().hex[:12]}",
                "payment_id": razorpay_payment_id,
                "amount": amount_paise,
                "status": "processed",
                "is_mock": True,
            }

    payload = json.dumps({"amount": amount_paise}).encode("utf-8")
    creds = base64.b64encode(f"{settings.RAZORPAY_KEY_ID}:{settings.RAZORPAY_KEY_SECRET}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        f"https://api.razorpay.com/v1/payments/{razorpay_payment_id}/refund",
        data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Basic {creds}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            data["is_mock"] = False
            return data
    except Exception as exc:
        raise PaymentProviderError(f"Failed issuing Razorpay refund: {exc}") from exc

