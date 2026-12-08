"""
SmartTheater Gemini API Service
Performs AI-powered sentiment analysis and ticket summarization using Google Gemini.
Falls back to robust heuristic analysis if the Gemini API key is missing or network is unreachable.
"""

import json
import logging
import re
import requests
from typing import Dict, Any, Optional

from app.core.config import settings
from app.models.support_ticket import TicketSentiment

logger = logging.getLogger(__name__)

GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent"


def analyze_ticket_with_gemini(subject: str, description: str) -> Dict[str, Any]:
    """
    Analyzes ticket subject and description using Google Gemini API.
    Returns:
        dict: {
            "sentiment": "Positive" | "Neutral" | "Negative",
            "summary": str,
            "is_ai_generated": bool,
            "key_issues": list[str]
        }
    """
    api_key = settings.GEMINI_API_KEY.strip() if hasattr(settings, "GEMINI_API_KEY") else ""

    if not api_key:
        logger.info("Gemini API key not configured. Using rule-based fallback for sentiment and summary.")
        return _fallback_analysis(subject, description)

    prompt = f"""You are an AI support assistant for SmartTheater, a cinema booking platform.
Analyze this customer support ticket:

Subject: {subject}
Description: {description}

Task:
1. Determine customer sentiment: Choose exactly one from ["Positive", "Neutral", "Negative"].
2. Write a concise 1-2 sentence executive summary of the issue.
3. Identify 2-3 key technical or business issue tags.

Return ONLY a valid JSON object with this exact format (no markdown code blocks, no backticks):
{{
  "sentiment": "Negative",
  "summary": "Customer was charged via UPI but ticket reference was not generated.",
  "key_issues": ["payment deduction", "missing booking"]
}}
"""

    headers = {"Content-Type": "application/json"}
    payload = {
        "contents": [
            {
                "parts": [{"text": prompt}]
            }
        ],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 256,
        }
    }

    try:
        response = requests.post(
            f"{GEMINI_API_URL}?key={api_key}",
            headers=headers,
            json=payload,
            timeout=8.0
        )

        if response.status_code == 200:
            data = response.json()
            candidates = data.get("candidates", [])
            if candidates:
                raw_text = candidates[0].get("content", {}).get("parts", [{}])[0].get("text", "")
                cleaned_text = raw_text.strip()
                if cleaned_text.startswith("```json"):
                    cleaned_text = cleaned_text[7:]
                if cleaned_text.startswith("```"):
                    cleaned_text = cleaned_text[3:]
                if cleaned_text.endswith("```"):
                    cleaned_text = cleaned_text[:-3]
                cleaned_text = cleaned_text.strip()

                parsed = json.loads(cleaned_text)

                # Validate sentiment enum value
                sentiment = parsed.get("sentiment", "Neutral").capitalize()
                if sentiment not in ["Positive", "Neutral", "Negative"]:
                    sentiment = "Neutral"

                summary = parsed.get("summary", "").strip() or _build_fallback_summary(subject, description)
                key_issues = parsed.get("key_issues", [])

                logger.info(f"Gemini analysis successful: sentiment={sentiment}")
                return {
                    "sentiment": sentiment,
                    "summary": summary,
                    "is_ai_generated": True,
                    "key_issues": key_issues
                }
        else:
            logger.warning(f"Gemini API returned status {response.status_code}: {response.text}")

    except Exception as e:
        logger.warning(f"Gemini API call failed ({e}). Reverting to rule-based analysis.")

    return _fallback_analysis(subject, description)


def _fallback_analysis(subject: str, description: str) -> Dict[str, Any]:
    """Rule-based sentiment and summary fallback."""
    text_lower = f"{subject} {description}".lower()

    negative_kw = [
        "frustrated", "angry", "terrible", "unacceptable", "refund", "charged twice",
        "not working", "failed", "never received", "missing", "wrong", "broken",
        "stuck", "problem", "issue", "error", "cannot", "can't", "crashed", "deducted"
    ]
    positive_kw = [
        "thank", "great", "excellent", "love", "amazing", "helpful", "satisfied",
        "perfect", "fantastic", "wonderful", "resolved"
    ]

    neg_score = sum(1 for kw in negative_kw if kw in text_lower)
    pos_score = sum(1 for kw in positive_kw if kw in text_lower)

    if neg_score > pos_score:
        sentiment = TicketSentiment.negative.value
    elif pos_score > neg_score:
        sentiment = TicketSentiment.positive.value
    else:
        sentiment = TicketSentiment.neutral.value

    summary = _build_fallback_summary(subject, description)

    return {
        "sentiment": sentiment,
        "summary": summary,
        "is_ai_generated": False,
        "key_issues": []
    }


def _build_fallback_summary(subject: str, description: str) -> str:
    """Build a concise fallback summary sentence."""
    sentences = re.split(r'(?<=[.!?])\s+', description.strip())
    summary = sentences[0] if sentences else subject
    if len(summary) > 200:
        summary = summary[:197] + "..."
    return f"{subject}: {summary}" if subject and subject not in summary else summary
