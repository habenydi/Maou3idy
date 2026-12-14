"""Tools for any logged-in user: own profile and notifications."""

from app.api import gateway
from app.tools.registry import LOGGED_IN, tool


@tool(roles=LOGGED_IN)
def get_my_profile() -> dict:
    """Get the logged-in user's own account data (name, email, phone, role)."""
    return gateway.get("/users/my-data")


@tool(roles=LOGGED_IN, confirm=True)
def update_my_profile(name: str | None = None, phone: str | None = None) -> dict:
    """Update the logged-in user's name and/or phone number. Only pass the fields to change."""
    body = {k: v for k, v in {"name": name, "phone": phone}.items() if v}
    if not body:
        return {"error": "Nothing to update."}
    return gateway.patch("/users/my-data", body)


@tool(roles=LOGGED_IN)
def get_my_notifications(unread_only: bool = False) -> dict:
    """Get the logged-in user's notifications."""
    path = "/notification/unread" if unread_only else "/notification/mine"
    return {"notifications": gateway.get(path)}


@tool(roles=LOGGED_IN)
def mark_all_notifications_read() -> dict:
    """Mark all of the logged-in user's notifications as read."""
    return gateway.patch("/notification/mark-all-read")
