import json

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.api import gateway
from app.db.connection import get_db
from app.db.model import Conversation
from app.repositories import conversation as conversation_repo
from app.repositories import pending_action as pending_repo
from app.schemas.chat import ChatRequest, ChatResponse, PendingActionOut
from app.schemas.context import CurrentUser, current_token, current_user
from app.services.agent import AgentResult, format_trace, execute_confirmed, run_agent
from app.services.llm import LLMUnavailable, TokenLimitReached

router = APIRouter(
    prefix="/chat",
    tags=["chat"],
)


def authenticate(request: Request) -> CurrentUser | None:
    """Take the user's platform session and ask the platform who they are.

    The browser sends the httpOnly `access_token` cookie when this service is
    served behind the same nginx as the platform (e.g. /ai). An
    `Authorization: Bearer <token>` header is accepted for other clients.
    """
    token = request.cookies.get("access_token")
    auth_header = request.headers.get("authorization", "")
    if not token and auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()

    current_token.set(token)
    current_user.set(None)
    if not token:
        return None

    me = gateway.get("/auth/me")  # the platform verifies the JWT, not us
    if not isinstance(me, dict) or "error" in me or "sub" not in me:
        current_token.set(None)  # invalid/expired: continue as a visitor
        return None
    user = CurrentUser(**me)
    current_user.set(user)
    return user


def _respond(db: Session, conversation: Conversation, user_text: str, result: AgentResult) -> ChatResponse:
    conversation_repo.add_message(db, conversation.id, "user", user_text)
    for trace in result.tool_trace:
        conversation_repo.add_message(db, conversation.id, "tool", trace)
    conversation_repo.add_message(db, conversation.id, "assistant", result.answer)

    pending = None
    if result.pending_action is not None:
        a = result.pending_action
        pending = PendingActionOut(id=a.id, tool=a.tool_name, arguments=pending_repo.arguments_of(a))
    return ChatResponse(response=result.answer, conversation_id=conversation.public_id, pending_action=pending)


def _run(db: Session, conversation: Conversation, prompt: str, stored_text: str, trace: list[str] | None = None) -> ChatResponse:
    try:
        history = conversation_repo.get_history(db, conversation.id)
        result = run_agent(prompt, conversation.id, db, history)
    except TokenLimitReached:
        raise HTTPException(status_code=429, detail="reach the limit")
    except LLMUnavailable:
        raise HTTPException(
            status_code=503,
            detail="The AI is busy right now, please try again in a moment.",
        )
    result.tool_trace[:0] = trace or []
    return _respond(db, conversation, stored_text, result)


@router.post("/", response_model=ChatResponse)
def chat(body: ChatRequest, request: Request, db: Session = Depends(get_db)):
    user = authenticate(request)
    owner_id = user.sub if user else None

    if body.conversation_id is None:
        conversation = conversation_repo.create_conversation(db, owner_id)
    else:
        conversation = conversation_repo.get_owned_conversation(db, str(body.conversation_id), owner_id)
        if conversation is None:
            raise HTTPException(status_code=404, detail="Conversation not found")

    return _run(db, conversation, body.message, body.message)


@router.post("/actions/{action_id}/confirm", response_model=ChatResponse)
def confirm_action(action_id: int, request: Request, db: Session = Depends(get_db)):
    user = authenticate(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Please log in again.")
    action = pending_repo.get_open(db, action_id, user.sub)
    if action is None:
        raise HTTPException(status_code=404, detail="This action expired or was already handled.")

    pending_repo.set_status(db, action, "confirmed")
    outcome = execute_confirmed(action)

    # Let the agent explain the outcome (and continue if something else is needed).
    prompt = (
        f"[The user pressed Confirm. The platform ran {action.tool_name} "
        f"with {action.arguments} and returned: {json.dumps(outcome, default=str, ensure_ascii=False)}] "
        "Tell the user the result."
    )
    trace = format_trace(action.tool_name, pending_repo.arguments_of(action), outcome)
    conversation = conversation_repo.get_conversation(db, action.conversation_id)
    stored_text = f"✅ Confirmed: {action.tool_name}"
    try:
        return _run(db, conversation, prompt, stored_text, [trace])
    except HTTPException:
        # The action already ran: never answer with an error now, or the user
        # may think it failed and do it twice. Report the platform's result.
        answer = _plain_outcome(action.tool_name, outcome)
        return _respond(db, conversation, stored_text, AgentResult(answer=answer, tool_trace=[trace]))


def _plain_outcome(tool_name: str, outcome) -> str:
    action = tool_name.replace("_", " ").capitalize()
    if isinstance(outcome, dict) and "error" in outcome:
        return f"{action}: the platform answered \"{outcome['error']}\"."
    return f"{action}: done."


@router.post("/actions/{action_id}/cancel", response_model=ChatResponse)
def cancel_action(action_id: int, request: Request, db: Session = Depends(get_db)):
    user = authenticate(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Please log in again.")
    action = pending_repo.get_open(db, action_id, user.sub)
    if action is None:
        raise HTTPException(status_code=404, detail="This action expired or was already handled.")

    pending_repo.set_status(db, action, "cancelled")
    answer = "Okay, I cancelled it. Nothing was changed."
    conversation_repo.add_message(db, action.conversation_id, "user", f"❌ Cancelled: {action.tool_name}")
    conversation_repo.add_message(db, action.conversation_id, "assistant", answer)
    conversation = conversation_repo.get_conversation(db, action.conversation_id)
    return ChatResponse(response=answer, conversation_id=conversation.public_id)
