from uuid import UUID

from pydantic import BaseModel


class ChatRequest(BaseModel):
    message: str
    conversation_id: UUID | None = None  # omit to start a new conversation


class PendingActionOut(BaseModel):
    """An action waiting for the user: show Confirm / Cancel buttons for it."""

    id: int
    tool: str
    arguments: dict


class ChatResponse(BaseModel):
    response: str
    conversation_id: str  # random UUID
    pending_action: PendingActionOut | None = None
