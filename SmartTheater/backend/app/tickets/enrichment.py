"""
Gemini AI enrichment for support tickets (display data ONLY).
- Receives MASKED text only (never raw PII)
- 3-second timeout
- Schema-validated JSON: {sentiment, summary, entities}
- On any failure/missing key, falls back to keyword sentiment & regex entities and flags ai_enrichment_unavailable=True.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Callable, Optional
import urllib.request

from pydantic import BaseModel, Field

from app.core.config import settings

logger = logging.getLogger(__name__)

_gemini_transport: Optional[Callable[[str], dict[str, Any]]] = None


def set_gemini_transport(fn: Optional[Callable[[str], dict[str, Any]]]) -> None:
    """Optional transport override for testing timeout/failure/JSON validation."""
    global _gemini_transport
    _gemini_transport = fn


class GeminiEnrichmentOutput(BaseModel):
    sentiment: str = Field(..., pattern=r"^(Positive|Neutral|Negative)$")
    summary: str = Field(..., min_length=3, max_length=300)
    entities: dict[str, Any] = Field(default_factory=dict)


def _keyword_sentiment(text: str) -> str:
    text_lower = text.lower()
    neg = [
        "frustrated", "angry", "terrible", "unacceptable", "refund", "twice", "double",
        "not working", "failed", "never received", "missing", "wrong", "broken",
        "stuck", "problem", "issue", "error", "cannot", "can't", "unable", "hurt",
    ]
    pos = [
        "thank", "great", "excellent", "love", "amazing", "helpful", "satisfied",
        "perfect", "fantastic", "wonderful",
    ]
    neg_score = sum(1 for kw in neg if kw in text_lower)
    pos_score = sum(1 for kw in pos if kw in text_lower)
    if neg_score > pos_score:
        return "Negative"
    if pos_score > neg_score:
        return "Positive"
    return "Neutral"


def _simple_summary(masked_text: str) -> str:
    sentences = re.split(r"(?<=[.!?])\s+", masked_text.strip())
    first = sentences[0] if sentences else masked_text.strip()
    if len(first) > 200:
        return first[:197] + "..."
    return first


def _regex_entities(masked_text: str, related_booking_ref: Optional[str]) -> dict[str, Any]:
    refs = re.findall(r"\b(?:ST|BK|TR)-\d{2,}(?:-\d{2,})?\b", masked_text, flags=re.IGNORECASE)
    if related_booking_ref and related_booking_ref not in refs:
        refs.append(related_booking_ref)
    amounts = re.findall(r"(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d{1,2})?", masked_text, flags=re.IGNORECASE)
    channels = [ch for ch in ("upi", "card", "netbanking", "razorpay", "imax") if ch in masked_text.lower()]
    return {"references": refs, "amounts": amounts, "channels": channels}


def _call_gemini_api(masked_text: str) -> dict[str, Any]:
    if _gemini_transport is not None:
        return _gemini_transport(masked_text)

    if not settings.GEMINI_API_KEY.strip():
        raise RuntimeError("GEMINI_API_KEY is not configured.")

    prompt = (
        "Analyze this masked cinema support ticket. Return ONLY valid JSON with keys: "
        '"sentiment" ("Positive"|"Neutral"|"Negative"), "summary" (one sentence), '
        '"entities" (object with references/amounts/channels arrays). Text: ' + masked_text
    )
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.0-flash:generateContent?key={settings.GEMINI_API_KEY}"
    )
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
    }).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=3) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
        text_out = raw["candidates"][0]["content"]["parts"][0]["text"]
        return json.loads(text_out)


def enrich_ticket(masked_text: str, related_booking_ref: Optional[str] = None) -> dict[str, Any]:
    """
    Enrich a PII-masked ticket using Gemini (3s timeout) with safe deterministic fallback.
    Never sets category, priority, SLA, status, or routing.
    """
    fallback_entities = _regex_entities(masked_text, related_booking_ref)
    try:
        raw = _call_gemini_api(masked_text)
        validated = GeminiEnrichmentOutput.model_validate(raw)
        return {
            "sentiment": validated.sentiment,
            "summary": validated.summary,
            "entities": validated.entities or fallback_entities,
            "ai_enrichment_unavailable": False,
        }
    except Exception as exc:
        logger.info("Gemini enrichment unavailable (%s); using fallback.", exc)
        return {
            "sentiment": _keyword_sentiment(masked_text),
            "summary": _simple_summary(masked_text),
            "entities": fallback_entities,
            "ai_enrichment_unavailable": True,
        }

