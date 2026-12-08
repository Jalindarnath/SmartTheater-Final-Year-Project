"""PII masking utilities used before any AI call (classifier, Gemini, embeddings)."""

import re


def _luhn_valid(digits: str) -> bool:
    """Validate payment card digit sequence with Luhn checksum."""
    if not digits.isdigit() or not (13 <= len(digits) <= 19):
        return False
    total = 0
    reverse_digits = digits[::-1]
    for idx, ch in enumerate(reverse_digits):
        n = int(ch)
        if idx % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def _mask_luhn_cards(text: str) -> str:
    def _replace(match: re.Match) -> str:
        raw = match.group(0)
        digits = re.sub(r"[\s-]", "", raw)
        return "[CARD]" if _luhn_valid(digits) else raw

    return re.sub(r"(?<!\d)(?:\d[\s-]?){13,19}(?!\d)", _replace, text)


def mask_pii(text: str) -> str:
    """
    Mask PII before any AI processing:
    - email -> [EMAIL]
    - UPI ID -> [UPI]
    - Indian phone (+91 or 10 digits starting 6-9) -> [PHONE]
    - Luhn-valid card (13-19 digits) -> [CARD]
    - Self-introduction name ("my name is / this is / I am X") -> [NAME]
    """
    if not text:
        return ""

    out = text
    # Email (must have a dot in domain; UPI handles like name@okhdfcbank usually lack a dot)
    out = re.sub(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b", "[EMAIL]", out)
    # UPI ID (word@bankhandle without dot)
    out = re.sub(r"\b[A-Za-z0-9._-]+@[A-Za-z]{3,20}\b", "[UPI]", out)
    # Luhn-valid cards before phone masking
    out = _mask_luhn_cards(out)
    # Indian phone numbers (+91 optional, 10 digits starting 6-9)
    out = re.sub(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)", "[PHONE]", out)
    # Self-introduced names ("my name is X", "this is X", "I am X" - 1 to 2 capitalized or simple words)
    out = re.sub(
        r"\b((?:my name is|this is|i am|i'm)\s+)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b",
        r"\1[NAME]",
        out,
        flags=re.IGNORECASE,
    )
    return out

