"""Tool registry.

A tool is a plain Python function with type hints and a docstring; Gemini
builds the function schema from them. The @tool decorator adds two rules:

- roles:   who may use it. The model is only shown the tools of the current
           user's role, and the role is checked again before execution.
- confirm: the action changes data on the platform. It is never executed
           directly: it becomes a pending action that the user must confirm.
"""

from dataclasses import dataclass
from typing import Callable

# Platform roles (auth service Prisma enum).
PATIENT = "USER"
DOCTOR = "DOCTOR"
ADMIN = "ADMIN"
PENDING_DOCTOR = "PENDING_DOCTOR"

ANYONE = None  # also works for visitors who are not logged in
LOGGED_IN = frozenset({PATIENT, DOCTOR, ADMIN, PENDING_DOCTOR})


@dataclass(frozen=True)
class Tool:
    name: str
    func: Callable
    roles: frozenset[str] | None
    confirm: bool

    def allowed_for(self, role: str | None) -> bool:
        return self.roles is None or (role is not None and role in self.roles)


TOOLS: dict[str, Tool] = {}


def tool(roles=ANYONE, confirm: bool = False):
    def register(func: Callable) -> Callable:
        if func.__name__ in TOOLS:
            raise ValueError(f"Duplicate tool name: {func.__name__}")
        allowed = None if roles is None else frozenset(
            {roles} if isinstance(roles, str) else roles
        )
        TOOLS[func.__name__] = Tool(func.__name__, func, allowed, confirm)
        return func

    return register


def tools_for_role(role: str | None) -> list[Tool]:
    return [t for t in TOOLS.values() if t.allowed_for(role)]
