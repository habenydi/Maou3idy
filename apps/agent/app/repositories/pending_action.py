import json
from datetime import timedelta, timezone

from sqlalchemy.orm import Session

from app.db.model import PendingAction, utcnow

EXPIRES_AFTER = timedelta(minutes=10)


def create(db: Session, conversation_id: int, user_id: str, tool_name: str, arguments: dict) -> PendingAction:
    # Only one open proposal per conversation: a new one replaces the old.
    db.query(PendingAction).filter(
        PendingAction.conversation_id == conversation_id,
        PendingAction.status == "pending",
    ).update({"status": "cancelled"})
    action = PendingAction(
        conversation_id=conversation_id,
        user_id=user_id,
        tool_name=tool_name,
        arguments=json.dumps(arguments),
    )
    db.add(action)
    db.commit()
    db.refresh(action)
    return action


def get_open(db: Session, action_id: int, user_id: str) -> PendingAction | None:
    """The action if it is still pending, belongs to this user and hasn't expired."""
    action = db.get(PendingAction, action_id)
    if action is None or action.user_id != user_id or action.status != "pending":
        return None
    created_at = action.created_at
    if created_at.tzinfo is None:  # some drivers drop the timezone
        created_at = created_at.replace(tzinfo=timezone.utc)
    if utcnow() - created_at > EXPIRES_AFTER:
        set_status(db, action, "expired")
        return None
    return action


def set_status(db: Session, action: PendingAction, status: str) -> None:
    action.status = status
    db.commit()


def arguments_of(action: PendingAction) -> dict:
    return json.loads(action.arguments)
