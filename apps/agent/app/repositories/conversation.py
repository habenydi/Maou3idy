from sqlalchemy.orm import Session

from app.db.model import Conversation, Message


def create_conversation(db: Session, owner_id: str | None = None) -> Conversation:
    conversation = Conversation(owner_id=owner_id)
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return conversation


def get_conversation(db: Session, conversation_id: int) -> Conversation | None:
    return db.get(Conversation, conversation_id)


def get_owned_conversation(
    db: Session, public_id: str, owner_id: str | None
) -> Conversation | None:
    """The conversation only if it belongs to this requester.

    A logged-in user only gets their own conversations; a visitor (owner_id
    None) only gets visitor conversations. Anything else looks like "not found",
    so ids of other people's conversations are not revealed.
    """
    conversation = (
        db.query(Conversation).filter(Conversation.public_id == public_id).one_or_none()
    )
    if conversation is None or conversation.owner_id != owner_id:
        return None
    return conversation


def add_message(
    db: Session, conversation_id: int, role: str, content: str
) -> Message:
    message = Message(conversation_id=conversation_id, role=role, content=content)
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


def get_history(db: Session, conversation_id: int, limit: int = 30) -> list[Message]:
    messages = (
        db.query(Message)
        .filter(Message.conversation_id == conversation_id)
        .order_by(Message.id.desc())
        .limit(limit)
        .all()
    )
    return list(reversed(messages))
