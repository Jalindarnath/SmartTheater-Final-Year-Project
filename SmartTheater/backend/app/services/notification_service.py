"""In-app notification helper for customers, theater owners, and staff."""

from __future__ import annotations

import uuid
from typing import Optional

from sqlalchemy.orm import Session

from app.models.theater_ops import UserNotification
from app.models.user import User, UserRole


def notify_user(
    db: Session,
    *,
    user_id: Optional[str],
    title: str,
    message: str,
    category: str = "system",
    theater_id: Optional[str] = None,
    link: Optional[str] = None,
) -> Optional[UserNotification]:
    """Queue an in-app notification row on the active DB session (no-op if user_id missing)."""
    if not user_id:
        return None
    note = UserNotification(
        id=str(uuid.uuid4()),
        user_id=user_id,
        theater_id=theater_id,
        category=category,
        title=title[:180],
        message=message,
        link=link,
        is_read=False,
    )
    db.add(note)
    return note


def notify_theater_admins(
    db: Session,
    *,
    theater_id: Optional[str],
    title: str,
    message: str,
    category: str = "system",
    link: Optional[str] = None,
) -> int:
    """Notify all active Theater Admins / Managers belonging to a theater."""
    if not theater_id:
        return 0
    users = (
        db.query(User.id)
        .filter(
            User.theater_id == theater_id,
            User.is_active == True,
            User.role.in_([UserRole.theater_admin, UserRole.theater_manager]),
        )
        .all()
    )
    count = 0
    for (uid,) in users:
        notify_user(
            db,
            user_id=uid,
            theater_id=theater_id,
            category=category,
            title=title,
            message=message,
            link=link,
        )
        count += 1
    return count
