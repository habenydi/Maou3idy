"""The Maou3idy agent loop.

1. The model only sees the tools allowed for the current user's role.
2. It answers with native Gemini function calls; read-only tools run
   immediately, as the user (their cookie is forwarded by app.api.gateway).
3. Tools that change data are never run by the model: they become a
   PendingAction that the user confirms from the UI (POST /chat/actions/{id}/confirm).
"""

import json
from dataclasses import dataclass, field
from datetime import datetime

from google.genai import types
from sqlalchemy.orm import Session

from app.db.model import Message, PendingAction
from app.repositories import pending_action as pending_repo
from app.schemas.context import get_current_user
from app.services.llm import generate
from app.tools.tools import TOOLS, Tool, tools_for_role

MAX_STEPS = 8
TRACE_LIMIT = 3000  # chars of a tool result kept in the conversation history


@dataclass
class AgentResult:
    answer: str
    tool_trace: list[str] = field(default_factory=list)
    pending_action: PendingAction | None = None


# ---------------------------------------------------------------- prompt

def build_system_prompt() -> str:
    user = get_current_user()
    if user is None:
        who = (
            "The user is NOT logged in. You can only search public information. "
            "For anything personal (booking, their appointments, profile...) ask them to log in first."
        )
    else:
        role = "patient" if user.role == "USER" else user.role.lower()
        who = f"The user is logged in as {user.name or 'unknown name'} (role: {role})."

    return f"""You are Maou3idy AI, the assistant of the Maou3idy doctor-booking platform.
You do not just answer questions: you act on the platform for the user with your tools.

{who}
Today is {datetime.now().strftime("%A %Y-%m-%d, %H:%M")}.

Rules:
- Use tools to get real data. Never invent doctors, ids, services, prices, dates or free times.
- To book: find the doctor (search_doctors), get the service (get_doctor_services),
  check free times (get_available_times), then call book_appointment.
  If several doctors, services or times fit, ask the user to choose instead of guessing.
- Ask for missing information (which day, which time...) rather than assuming it.
- Tools that change data are NOT executed when you call them: they return
  "waiting_for_user_confirmation". Then tell the user exactly what will happen
  (who, what, when, price) and ask them to confirm with the Confirm button.
  Never say an action is done unless a tool result says it succeeded.
- If a tool returns an error, explain it simply; if the session expired, ask the user to log in again.
- You are not a doctor: never give a diagnosis or treatment. For urgent symptoms,
  tell the user to call emergency services (141 / 15 in Morocco).
- Reply in the user's language (Darija, Arabic, French or English), short and clear.
- Don't show internal ids to the user unless they need them.
"""


# --------------------------------------------------------------- history

def _content(role: str, text: str) -> types.Content:
    return types.Content(role=role, parts=[types.Part(text=text)])


def build_messages(user_message: str, history: list[Message]) -> list[types.Content]:
    messages: list[types.Content] = []
    for m in history:
        if m.role == "assistant":
            content = _content("model", m.content)
        elif m.role == "tool":
            content = _content("user", f"[Result of a tool you called earlier] {m.content}")
        else:
            content = _content("user", m.content)
        # Gemini wants alternating roles: merge consecutive messages of the same role.
        if messages and messages[-1].role == content.role:
            messages[-1].parts.extend(content.parts)
        else:
            messages.append(content)
    if messages and messages[-1].role == "user":
        messages[-1].parts.append(types.Part(text=user_message))
    else:
        messages.append(_content("user", user_message))
    return messages


# ------------------------------------------------------------- execution

def format_trace(name: str, args: dict, result) -> str:
    text = json.dumps(result, default=str, ensure_ascii=False)
    if len(text) > TRACE_LIMIT:
        text = text[:TRACE_LIMIT] + "...(truncated)"
    return f"{name}({json.dumps(args, ensure_ascii=False)}) -> {text}"


def run_tool(tool: Tool, args: dict):
    try:
        return tool.func(**args)
    except TypeError as e:
        return {"error": f"Invalid arguments: {e}"}
    except Exception as e:  # a tool must never crash the conversation
        return {"error": f"Tool failed: {e}"}


def execute_confirmed(action: PendingAction):
    """Run a confirmed action, re-checking the role at execution time."""
    tool = TOOLS.get(action.tool_name)
    user = get_current_user()
    if tool is None or not tool.allowed_for(user.role if user else None):
        return {"error": "You are not allowed to do this action."}
    return run_tool(tool, pending_repo.arguments_of(action))


def _handle_call(call: types.FunctionCall, db: Session, conversation_id: int, result: AgentResult):
    name, args = call.name, dict(call.args or {})
    user = get_current_user()
    role = user.role if user else None
    tool = TOOLS.get(name)

    if tool is None or not tool.allowed_for(role):
        return name, args, {"error": f"The tool {name} is not available for this user."}

    if not tool.confirm:
        return name, args, run_tool(tool, args)

    # Data-changing action: propose it, don't run it.
    if user is None:
        return name, args, {"error": "The user must log in first."}
    if result.pending_action is not None:
        return name, args, {"error": "Only one action can be proposed at a time. Ask about the next one after this is confirmed."}
    action = pending_repo.create(db, conversation_id, user.sub, name, args)
    result.pending_action = action
    return name, args, {
        "status": "waiting_for_user_confirmation",
        "message": "NOT executed yet. Describe the action precisely and ask the user to press Confirm.",
    }


def run_agent(user_message: str, conversation_id: int, db: Session, history: list[Message]) -> AgentResult:
    messages = build_messages(user_message, history)
    functions = [t.func for t in tools_for_role(get_current_user().role if get_current_user() else None)]
    system_prompt = build_system_prompt()
    result = AgentResult(answer="")

    for _ in range(MAX_STEPS):
        response = generate(messages, system_prompt, functions)
        calls = response.function_calls

        if not calls:
            result.answer = (response.text or "").strip() or "Sorry, I couldn't answer that."
            return result

        # Keep the model's turn as-is (it carries Gemini's thought signatures).
        messages.append(response.candidates[0].content)
        parts = []
        for call in calls:
            name, args, output = _handle_call(call, db, conversation_id, result)
            result.tool_trace.append(format_trace(name, args, output))
            parts.append(types.Part.from_function_response(name=name, response={"result": output}))
        messages.append(types.Content(role="user", parts=parts))

    result.answer = "Sorry, I couldn't complete that request. Could you rephrase it?"
    return result
