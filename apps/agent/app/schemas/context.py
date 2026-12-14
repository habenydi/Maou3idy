"""Per-request state, isolated between concurrent requests by ContextVar."""

from contextvars import ContextVar

from pydantic import BaseModel


class CurrentUser(BaseModel):
    """The JWT payload as returned by the platform's GET /auth/me."""

    sub: str
    role: str  # USER | DOCTOR | ADMIN | PENDING_DOCTOR | REJECTED | BANNED
    name: str | None = None
    email: str | None = None
    verified: bool | None = None


current_token: ContextVar[str | None] = ContextVar("current_token", default=None)
current_user: ContextVar[CurrentUser | None] = ContextVar("current_user", default=None)


def get_current_token() -> str | None:
    return current_token.get()


def get_current_user() -> CurrentUser | None:
    return current_user.get()
