"""Admin tools: activity and audit logs."""

from app.api import gateway
from app.tools.registry import ADMIN, tool


@tool(roles=ADMIN)
def get_recent_activities() -> dict:
    """Get the most recent actions on the platform."""
    return {"activities": gateway.get("/admin/recent-activities")}


@tool(roles=ADMIN)
def get_activity_logs(page: int = 1, limit: int = 20) -> dict:
    """Get the paginated activity log (who did what and when)."""
    return gateway.get("/admin/activity-logs", {"page": page, "limit": limit})


@tool(roles=ADMIN)
def get_audit_logs() -> dict:
    """Get the audit log of admin, doctor and patient actions."""
    return {"logs": gateway.get("/admin/audit-logs")}
