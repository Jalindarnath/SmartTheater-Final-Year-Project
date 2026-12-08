"""
SmartTheater Automated Ticket Triage & Routing Service (Python FastAPI)
Rule-based text tokenization, priority evaluation, and team routing.
"""

import re
from typing import Dict, Any

CLASSIFICATION_RULES = [
    {
        "category": "Payment",
        "assigned_team": "Billing Team",
        "priority": "High",
        "keywords": [
            "payment", "upi", "deduct", "deducted", "charged", "debit", "debited",
            "refund", "money", "twice", "double", "failed transaction", "card",
            "netbanking", "wallet", "razorpay", "bank", "overcharged", "receipt"
        ],
        "confidence": 0.98,
        "explanation": "Financial transaction impact detected (keywords: {matches}). Routed to Billing Team with High priority."
    },
    {
        "category": "Booking",
        "assigned_team": "Booking Support",
        "priority": "High",
        "keywords": [
            "ticket", "tickets", "seat", "seats", "booking", "reservation",
            "not confirmed", "missing", "showtime", "screen", "theatre", "theater",
            "timing", "cancelled", "reschedule", "qr code", "m-ticket"
        ],
        "confidence": 0.96,
        "explanation": "Reservation and seat fulfillment impact detected (keywords: {matches}). Routed to Booking Support."
    },
    {
        "category": "Technical",
        "assigned_team": "Technical Support",
        "priority": "Medium",
        "keywords": [
            "loading", "crash", "crashing", "error", "bug", "website", "app",
            "stuck", "blank", "glitch", "slow", "login", "password", "otp",
            "button", "page", "not working", "server", "timeout", "freeze",
            "freezing", "hangs", "exception", "javascript", "browser", "white screen"
        ],
        "confidence": 0.92,
        "explanation": "Platform or system technical difficulty detected (keywords: {matches}). Routed to Technical Support."
    },
    {
        "category": "General",
        "assigned_team": "Customer Support",
        "priority": "Low",
        "keywords": [
            "wheelchair", "ramp", "accessibility", "sound", "imax", "popcorn",
            "snack", "parking", "clean", "staff", "help", "question", "info",
            "inquiry", "feedback", "great", "good", "experience"
        ],
        "confidence": 0.89,
        "explanation": "Customer hospitality or general inquiry detected (keywords: {matches}). Routed to Customer Support."
    }
]

def normalize_text(text: str) -> str:
    if not text:
        return ""
    text = text.lower()
    text = re.sub(r"[^\w\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()

def classify_ticket(subject: str, description: str) -> Dict[str, Any]:
    combined = normalize_text(f"{subject} {description}")
    words = combined.split()

    best_match = None
    highest_count = 0
    matched_kws = []

    for rule in CLASSIFICATION_RULES:
        matches = []
        for kw in rule["keywords"]:
            if " " in kw:
                if kw in combined:
                    matches.append(kw)
            else:
                if kw in words:
                    matches.append(kw)
        if len(matches) > highest_count:
            highest_count = len(matches)
            best_match = rule
            matched_kws = matches

    urgent_kws = ["urgent", "emergency", "asap", "immediately", "tonight", "show starts in"]
    has_urgent = any(u in combined for u in urgent_kws)

    if best_match and highest_count > 0:
        priority = "High" if has_urgent else best_match["priority"]
        explanation = best_match["explanation"].replace("{matches}", ", ".join(matched_kws))
        if has_urgent and best_match["priority"] != "High":
            explanation += " Priority escalated due to detected urgency."

        return {
            "category": best_match["category"],
            "priority": priority,
            "assigned_team": best_match["assigned_team"],
            "confidence": best_match["confidence"],
            "explanation": explanation,
            "matched_keywords": ", ".join(matched_kws)
        }

    # Fallback
    return {
        "category": "General",
        "priority": "High" if has_urgent else "Low",
        "assigned_team": "Customer Support",
        "confidence": 0.70,
        "explanation": "No specific category keywords identified. Assigned to Customer Support for manual review.",
        "matched_keywords": ""
    }
