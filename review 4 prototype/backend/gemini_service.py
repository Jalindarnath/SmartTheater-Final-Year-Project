"""
SmartTheater Gemini API Service
Performs AI-powered sentiment analysis and ticket summarization using Google Gemini.
Falls back to robust heuristic analysis if the Gemini API key is missing or offline.
"""

import os
import json
import logging
import re
import requests
from typing import Dict, Any

logger = logging.getLogger(__name__)

GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent"

def analyze_ticket_with_gemini(subject: str, description: str) -> Dict[str, Any]:
    """
    Analyzes ticket subject and description using Google Gemini API.
    Returns:
        dict: {
            "sentiment": "Positive" | "Neutral" | "Negative",
            "summary": str,
            "is_ai_generated": bool
        }
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not api_key:
        return _fallback_analysis(subject, description)

    prompt = f"""You are an AI support assistant for SmartTheater cinema booking platform.
Analyze this customer support ticket:

Subject: {subject}
Description: {description}

Task:
1. Determine customer sentiment: Choose exactly one from ["Positive", "Neutral", "Negative"].
2. Write a concise 1-2 sentence executive summary of the issue.

Return ONLY a valid JSON object with this exact format (no markdown code blocks, no backticks):
{{
  "sentiment": "Negative",
  "summary": "Customer was charged via UPI but ticket reference was not generated."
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
            "maxOutputTokens": 200,
        }
    }

    try:
        response = requests.post(
            f"{GEMINI_API_URL}?key={api_key}",
            headers=headers,
            json=payload,
            timeout=7.0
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
                sentiment = parsed.get("sentiment", "Neutral").capitalize()
                if sentiment not in ["Positive", "Neutral", "Negative"]:
                    sentiment = "Neutral"

                summary = parsed.get("summary", "").strip() or _build_fallback_summary(subject, description)
                return {
                    "sentiment": sentiment,
                    "summary": summary,
                    "is_ai_generated": True
                }
    except Exception as e:
        logger.warning(f"Gemini API call failed ({e}). Reverting to fallback.")

    return _fallback_analysis(subject, description)


def _fallback_analysis(subject: str, description: str) -> Dict[str, Any]:
    text_lower = f"{subject} {description}".lower()

    negative_kw = [
        "frustrated", "angry", "terrible", "unacceptable", "refund", "charged twice",
        "not working", "failed", "never received", "missing", "wrong", "broken",
        "stuck", "problem", "issue", "error", "cannot", "can't", "crashed", "deducted"
    ]
    positive_kw = [
        "thank", "great", "excellent", "love", "amazing", "helpful", "satisfied",
        "perfect", "fantastic", "wonderful"
    ]

    neg_score = sum(1 for kw in negative_kw if kw in text_lower)
    pos_score = sum(1 for kw in positive_kw if kw in text_lower)

    if neg_score > pos_score:
        sentiment = "Negative"
    elif pos_score > neg_score:
        sentiment = "Positive"
    else:
        sentiment = "Neutral"

    return {
        "sentiment": sentiment,
        "summary": _build_fallback_summary(subject, description),
        "is_ai_generated": False
    }


def _build_fallback_summary(subject: str, description: str) -> str:
    sentences = re.split(r'(?<=[.!?])\s+', description.strip())
    summary = sentences[0] if sentences else subject
    if len(summary) > 200:
        summary = summary[:197] + "..."
    return f"{subject}: {summary}" if subject and subject not in summary else summary
