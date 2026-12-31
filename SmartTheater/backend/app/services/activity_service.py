"""Helper to record persistent ActivityLog audit events on the active SQLAlchemy session."""

from __future__ import annotations

from typing import Any, Optional
import uuid

from sqlalchemy.orm import Session

from app.models.activity_log import ActivityLog
from app.models.user import User


def record_activity(
    db: Session,
    *,
    actor: Optional[User],
    action: str,
    entity_type: str,
    entity_id: Optional[str],
    summary: str,
    details: Optional[dict[str, Any]] = None,
    theater_id: Optional[str] = None,
) -> ActivityLog:
    """Attach a new ActivityLog entry to the active DB session."""
    resolved_theater_id = theater_id if theater_id is not None else getattr(actor, "theater_id", None)
    entry = ActivityLog(
        id=str(uuid.uuid4()),
        theater_id=resolved_theater_id,
        actor_id=actor.id if actor else None,
        actor_name=actor.full_name if actor else "System",
        actor_email=actor.email if actor else None,
        actor_role=(actor.role.value if hasattr(actor.role, "value") else str(actor.role)) if actor else "System",
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary,
        details=details,
    )
    db.add(entry)
    return entry

