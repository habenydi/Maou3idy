"""Admin tools: user management."""

from app.api import gateway
from app.tools.registry import ADMIN, tool


@tool(roles=ADMIN)
def search_users(search: str | None = None, role: str | None = None, page: int = 1, limit: int = 20) -> dict:
    """Find users by name/email and/or role, with their user id and status.
    role: e.g. "USER", "DOCTOR", "ADMIN", "PENDING_DOCTOR", "BANNED"."""
    return gateway.get("/admin/users", {"search": search, "role": role, "page": page, "limit": limit})


@tool(roles=ADMIN)
def get_user_details(user_id: str) -> dict:
    """Get one user's account details by user id."""
    return gateway.get(f"/users/{user_id}")


@tool(roles=ADMIN, confirm=True)
def disable_user(user_id: str) -> dict:
    """Disable a user account (they can no longer use the platform until re-activated)."""
    return gateway.patch(f"/admin/users/{user_id}/disable")


@tool(roles=ADMIN, confirm=True)
def activate_user(user_id: str) -> dict:
    """Re-activate a disabled user account."""
    return gateway.patch(f"/admin/users/{user_id}/activate")


@tool(roles=ADMIN, confirm=True)
def ban_user(user_id: str) -> dict:
    """Ban a user from the platform."""
    return gateway.patch(f"/admin/users/{user_id}/ban")


@tool(roles=ADMIN, confirm=True)
def delete_user(user_id: str) -> dict:
    """Permanently delete a user account. This cannot be undone."""
    return gateway.delete(f"/admin/users/{user_id}")
