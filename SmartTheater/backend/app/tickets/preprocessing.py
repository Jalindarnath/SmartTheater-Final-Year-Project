"""
9-step traceable pure preprocessing pipeline for support tickets.

Steps (in exact order):
  1. Join subject + description
  2. Unicode NFKC, strip HTML & control characters, collapse whitespace
  3. PII masking BEFORE anything else ([EMAIL], [PHONE], [CARD], [UPI], [NAME])
  4. Entity normalization ([BOOKING_ID], [AMOUNT], [SEAT], [TIME], [NUM])
  5. Lowercase while protecting placeholders
  6. Noise handling: squeeze repeated chars, expand abbreviations, strip emojis, remove punctuation
  7. Tokenise
  8. Stopword removal keeping negations & intent words
  9. TF-IDF input preparation (n-grams 1-2, sublinear_tf, min_df=2 in classifier)
"""

from __future__ import annotations

import html
import re
import unicodedata
from dataclasses import dataclass

from app.tickets.pii import mask_pii

PROTECTED_PLACEHOLDERS = (
    "[EMAIL]",
    "[PHONE]",
    "[CARD]",
    "[UPI]",
    "[NAME]",
    "[BOOKING_ID]",
    "[AMOUNT]",
    "[SEAT]",
    "[TIME]",
    "[NUM]",
)

_ABBREVIATIONS: dict[str, str] = {
    "pls": "please",
    "plz": "please",
    "plss": "please",
    "txn": "transaction",
    "txns": "transactions",
    "acc": "account",
    "acct": "account",
    "u": "you",
    "ur": "your",
    "amt": "amount",
    "tkt": "ticket",
    "tkts": "tickets",
    "msg": "message",
    "r": "are",
    "bcoz": "because",
    "coz": "because",
    "govt": "government",
    "ref": "reference",
}

# Small stopword list explicitly EXCLUDING negations and intent words:
# keeps: not, no, cannot, never, unable, without, urgent, help, please
_STOPWORDS = frozenset({
    "a", "an", "the", "is", "am", "are", "was", "were", "be", "been", "being",
    "i", "me", "my", "we", "our", "he", "she", "it", "its", "they", "them",
    "this", "that", "these", "those", "of", "at", "by", "for", "with", "about",
    "to", "from", "in", "on", "into", "and", "or", "but", "if", "so", "as",
    "hi", "hello", "dear", "team", "sir", "madam", "thanks", "thank", "here",
})


@dataclass
class TraceStep:
    step: int
    name: str
    input: str
    output: str

    def to_dict(self) -> dict:
        return {
            "step": self.step,
            "name": self.name,
            "input": self.input,
            "output": self.output,
        }


def step1_join_subject_description(subject: str, description: str) -> str:
    s = (subject or "").strip()
    d = (description or "").strip()
    if s and d:
        if d.lower().startswith(s.lower()):
            return d
        return f"{s}. {d}"
    return s or d


def step2_unicode_and_html_clean(text: str) -> str:
    norm = unicodedata.normalize("NFKC", text or "")
    norm = html.unescape(norm)
    norm = re.sub(r"<[^>]+>", " ", norm)
    # Strip control chars (except normal space/newline)
    norm = "".join(ch if (ch == " " or ch == "\n" or not unicodedata.category(ch).startswith("C")) else " " for ch in norm)
    return re.sub(r"\s+", " ", norm).strip()


def step3_mask_pii(text: str) -> str:
    return mask_pii(text)


def step4_normalize_entities(text: str) -> str:
    out = text
    # Booking / transaction IDs (ST-261016-0842, ST-1048, SMT25306, TR-48291, BK12345)
    out = re.sub(r"\b(?:ST|BK|TR)-\d{2,}(?:-\d{2,})?\b", "[BOOKING_ID]", out, flags=re.IGNORECASE)
    out = re.sub(r"\b(?:SMT|ORD|TXN)\d{4,}\b", "[BOOKING_ID]", out, flags=re.IGNORECASE)
    # Money amounts (₹687.20, Rs. 500, INR 320)
    out = re.sub(r"(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d{1,2})?", "[AMOUNT]", out, flags=re.IGNORECASE)
    # Times (7:30 PM, 19:30, 10:45 am)
    out = re.sub(r"\b\d{1,2}:\d{2}(?:\s*[ap]m)?\b", "[TIME]", out, flags=re.IGNORECASE)
    # Seat labels (H7, A12, J10) — excluding already-bracketed tokens
    out = re.sub(r"(?<!\[)\b[A-K](?:1[0-9]|20|[1-9])\b(?!\])", "[SEAT]", out)
    # Remaining standalone numbers
    out = re.sub(r"(?<!\[)\b\d+(?:\.\d+)?\b(?!\])", "[NUM]", out)
    return re.sub(r"\s+", " ", out).strip()


def step5_lowercase_protect_placeholders(text: str) -> str:
    # Protect both uppercase and lowercase placeholder forms so idempotency holds
    placeholder_map: dict[str, str] = {}
    protected = text
    for idx, ph in enumerate(PROTECTED_PLACEHOLDERS):
        token = f"__ph_{idx}__"
        placeholder_map[token] = ph
        protected = re.sub(re.escape(ph), token, protected, flags=re.IGNORECASE)
    lowered = protected.lower()
    for token, ph in placeholder_map.items():
        lowered = lowered.replace(token, ph)
    return lowered


def _squeeze_word_repeats(word: str) -> str:
    # Keep placeholders untouched; squeeze 3+ consecutive identical chars to 1
    if word.startswith("[") and word.endswith("]"):
        return word
    return re.sub(r"(.)\1{2,}", r"\1", word)


def step6_noise_handling(text: str) -> str:
    # Strip emojis & non-ASCII symbols while keeping ASCII letters, digits, spaces, brackets
    cleaned_chars = []
    for ch in text:
        if ch.isascii() and (ch.isalnum() or ch in " []'_"):
            cleaned_chars.append(ch)
        elif ch.isascii():
            cleaned_chars.append(" ")
        else:
            # Strip emojis / non-ASCII punctuation
            cat = unicodedata.category(ch)
            if cat.startswith(("So", "Sk", "Sm", "Sc", "P")):
                cleaned_chars.append(" ")
            elif ch.isalpha():
                cleaned_chars.append(ch)
            else:
                cleaned_chars.append(" ")
    collapsed = re.sub(r"\s+", " ", "".join(cleaned_chars)).strip()

    # Protect placeholders, remove stray apostrophes/punct, squeeze repeats & expand abbreviations
    tokens_out = []
    for raw_tok in collapsed.split():
        if raw_tok in PROTECTED_PLACEHOLDERS:
            tokens_out.append(raw_tok)
            continue
        tok = raw_tok.strip("'")
        if not tok:
            continue
        tok = _squeeze_word_repeats(tok)
        tok = _ABBREVIATIONS.get(tok, tok)
        tokens_out.append(tok)
    return " ".join(tokens_out)


def step7_tokenize(text: str) -> list[str]:
    return [tok for tok in text.split() if tok]


def step8_remove_stopwords(tokens: list[str]) -> list[str]:
    return [tok for tok in tokens if tok in PROTECTED_PLACEHOLDERS or tok not in _STOPWORDS]


def step9_prepare_tfidf_text(tokens: list[str]) -> str:
    return " ".join(tokens)


def run(
    text: str,
    *,
    subject: str = "",
    trace: bool = False,
) -> str | tuple[str, list[dict]]:
    """
    Execute the 9-step preprocessing pipeline.
    When trace=True, returns (final_text, [step_dicts]).
    """
    traces: list[TraceStep] = []

    raw_input = f"subject={subject!r}, description={text!r}" if subject else (text or "")
    s1 = step1_join_subject_description(subject, text)
    traces.append(TraceStep(1, "join_subject_description", raw_input, s1))

    s2 = step2_unicode_and_html_clean(s1)
    traces.append(TraceStep(2, "unicode_nfkc_strip_html_whitespace", s1, s2))

    s3 = step3_mask_pii(s2)
    traces.append(TraceStep(3, "pii_masking", s2, s3))

    s4 = step4_normalize_entities(s3)
    traces.append(TraceStep(4, "entity_normalization", s3, s4))

    s5 = step5_lowercase_protect_placeholders(s4)
    traces.append(TraceStep(5, "lowercase_with_protected_placeholders", s4, s5))

    s6 = step6_noise_handling(s5)
    traces.append(TraceStep(6, "noise_squeeze_abbrev_strip_emoji_punct", s5, s6))

    s7_tokens = step7_tokenize(s6)
    s7_str = " | ".join(s7_tokens)
    traces.append(TraceStep(7, "tokenize", s6, s7_str))

    s8_tokens = step8_remove_stopwords(s7_tokens)
    s8_str = " | ".join(s8_tokens)
    traces.append(TraceStep(8, "stopword_removal_keep_negations", s7_str, s8_str))

    s9 = step9_prepare_tfidf_text(s8_tokens)
    traces.append(TraceStep(9, "tfidf_ready_text", s8_str, s9))

    if trace:
        return s9, [t.to_dict() for t in traces]
    return s9
