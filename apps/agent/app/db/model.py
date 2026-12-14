import uuid
from datetime import datetime, timezone

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from app.db.connection import Base


def utcnow():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True)
    email = Column(String, unique=True, index=True)


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(Integer, primary_key=True, index=True)  # internal only, never exposed
    # The id clients see: random, so conversations can't be found by guessing.
    public_id = Column(
        String(36), unique=True, index=True, nullable=False, default=lambda: str(uuid.uuid4())
    )
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)  # unused, legacy
    # Platform user id (JWT sub) of the owner; NULL for a visitor (not logged in) conversation.
    owner_id = Column(String, nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    messages = relationship(
        "Message",
        back_populates="conversation",
        order_by="Message.id",
        cascade="all, delete-orphan",
    )


class Message(Base):
    __tablename__ = "messages"

    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(
        Integer, ForeignKey("conversations.id"), nullable=False, index=True
    )
    role = Column(String, nullable=False)  # "user", "assistant" or "tool"
    content = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    conversation = relationship("Conversation", back_populates="messages")


class PendingAction(Base):
    """A data-changing tool call the agent proposed and the user must confirm."""

    __tablename__ = "pending_actions"

    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(
        Integer, ForeignKey("conversations.id"), nullable=False, index=True
    )
    user_id = Column(String, nullable=False, index=True)  # platform user id (JWT sub)
    tool_name = Column(String, nullable=False)
    arguments = Column(Text, nullable=False)  # JSON
    status = Column(String, nullable=False, default="pending")  # pending|confirmed|cancelled|expired
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
