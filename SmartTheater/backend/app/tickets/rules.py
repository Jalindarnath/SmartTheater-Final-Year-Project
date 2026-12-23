"""
Deterministic safety detection, confidence routing, priority, and SLA rules engine.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from typing import Any, Optional

import yaml

from app.services.routing_service import CATEGORY_TO_DEPARTMENT

RULES_FILE = Path(__file__).resolve().parent / "rules" / "safety_terms.yaml"

PRIORITY_ORDER = ["P4-LOW", "P3-MEDIUM", "P2-HIGH", "P1-CRITICAL"]

_rules_cache: dict[str, Any] | None = None


def load_rules(force_reload: bool = False) -> dict[str, Any]:
    global _rules_cache
    if _rules_cache is None or force_reload:
        with open(RULES_FILE, encoding="utf-8") as f:
            _rules_cache = yaml.safe_load(f)
    return _rules_cache


def save_rules(new_rules: dict[str, Any]) -> dict[str, Any]:
    global _rules_cache
    import os
    import tempfile
    current = load_rules().copy()
    current.update(new_rules)
    current["version"] = int(current.get("version", 1)) + 1
    fd, tmp_path = tempfile.mkstemp(dir=str(RULES_FILE.parent), suffix=".yaml.tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            yaml.safe_dump(current, f, sort_keys=False)
        os.replace(tmp_path, RULES_FILE)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise
    _rules_cache = current
    return current


def _normalize_for_safety(text: str) -> str:
    """Lowercase and squeeze 3+ repeated characters (e.g. dhhuan -> dhuan, hannging -> hanging)."""
    lowered = re.sub(r"\s+", " ", (text or "").lower()).strip()
    # Also fix common double-letter typos like dhhuan -> dhuan, hannging -> hanging, pleasse -> please
    tokens = []
    for tok in lowered.split():
        if tok.startswith("[") and tok.endswith("]"):
            tokens.append(tok)
            continue
        # Squeeze 3+ identical chars to 1, and handle specific safety typos
        sq = re.sub(r"(.)\1{2,}", r"\1", tok)
        sq = sq.replace("dhhuan", "dhuan").replace("hannging", "hanging").replace("harased", "harassed")
        tokens.append(sq)
    return " ".join(tokens)


def check_safety_critical(text: str) -> tuple[bool, list[str]]:
    """
    Evaluate phrase-aware safety patterns while ignoring informational/policy questions.
    Returns (is_safety_critical, matched_patterns).
    """
    rules = load_rules()
    normalized = _normalize_for_safety(text)

    for ignore_pat in rules.get("ignore_patterns", []):
        if re.search(ignore_pat, normalized, flags=re.IGNORECASE):
            return False, []

    matched = []
    for pat in rules.get("safety_patterns", []):
        if re.search(pat, normalized, flags=re.IGNORECASE):
            matched.append(pat)

    return bool(matched), matched


def _raise_one_level_cap_p2(priority: str) -> str:
    """Raise priority one level for imminent (<2h) shows, capped at P2-HIGH."""
    if priority == "P4-LOW":
        return "P3-MEDIUM"
    if priority == "P3-MEDIUM":
        return "P2-HIGH"
    return priority


def evaluate_ticket_rules(
    *,
    raw_text: str,
    predicted_category: str,
    confidence: float,
    show_datetime: Optional[datetime] = None,
    now: Optional[datetime] = None,
) -> dict[str, Any]:
    """
    Exact decision order:
      1. Safety check FIRST (before confidence check).
      2. Else confidence >= threshold -> Auto_Routed; < threshold -> Manual_Triage.
      3. Priority & SLA from rules config (+1 level if show starts within 2h, max P2-HIGH).
      4. Department from existing category -> department mapping.
    """
    rules = load_rules()
    threshold = float(rules.get("confidence_threshold", 0.75))
    sla_table = rules.get("priority_sla_hours", {})
    now = now or datetime.now(timezone.utc)
    fired_rules: list[str] = []

    # 1. SAFETY CHECK FIRST (do NOT consult confidence)
    is_safety, safety_matches = check_safety_critical(raw_text)
    if is_safety:
        p1_cfg = sla_table.get("P1-CRITICAL", {"priority": "P1-CRITICAL", "sla_minutes": 5})
        sla_minutes = int(p1_cfg.get("sla_minutes", 5))
        fired_rules.extend([f"safety_match:{m}" for m in safety_matches])
        return {
            "safety_critical": True,
            "status": "Escalated",
            "needs_staff_confirmation": False,
            "priority": "P1-CRITICAL",
            "sla_minutes": sla_minutes,
            "sla_due_at": now + timedelta(minutes=sla_minutes),
            "department": "Theater Operations",
            "escalation_reason": "Safety-critical incident detected; escalated to Theater Operations duty queue.",
            "matched_rules": fired_rules,
        }

    # 2. Confidence check
    if confidence >= threshold:
        status = "Auto_Routed"
        needs_confirm = False
        fired_rules.append(f"confidence_auto_routed:{confidence:.4f}>={threshold}")
        cfg = sla_table.get(predicted_category, {"priority": "P3-MEDIUM", "sla_minutes": 240})
    else:
        status = "Manual_Triage"
        needs_confirm = True
        fired_rules.append(f"confidence_manual_triage:{confidence:.4f}<{threshold}")
        cfg = sla_table.get("Manual_Triage", {"priority": "P3-MEDIUM", "sla_minutes": 240})

    priority = str(cfg.get("priority", "P3-MEDIUM"))
    sla_minutes = int(cfg.get("sla_minutes", 240))
    fired_rules.append(f"base_priority:{priority}:sla_{sla_minutes}m")

    # 3. Linked show starts within 2 hours -> raise one level, capped at P2-HIGH
    if show_datetime is not None:
        show_utc = show_datetime if show_datetime.tzinfo else show_datetime.replace(tzinfo=timezone.utc)
        delta = show_utc - now
        if timedelta(0) <= delta <= timedelta(hours=2):
            bumped = _raise_one_level_cap_p2(priority)
            if bumped != priority:
                fired_rules.append(f"show_within_2h_bump:{priority}->{bumped}")
                priority = bumped
            else:
                fired_rules.append("show_within_2h_cap_p2")

    department = CATEGORY_TO_DEPARTMENT.get(predicted_category, "Customer Experience")
    fired_rules.append(f"department_route:{predicted_category}->{department}")

    return {
        "safety_critical": False,
        "status": status,
        "needs_staff_confirmation": needs_confirm,
        "priority": priority,
        "sla_minutes": sla_minutes,
        "sla_due_at": now + timedelta(minutes=sla_minutes),
        "department": department,
        "escalation_reason": None,
        "matched_rules": fired_rules,
    }

