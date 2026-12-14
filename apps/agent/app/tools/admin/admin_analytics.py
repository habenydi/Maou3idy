"""Admin tools: platform statistics."""

from app.api import gateway
from app.tools.registry import ADMIN, tool


@tool(roles=ADMIN)
def get_admin_dashboard() -> dict:
    """Get the platform overview: number of users, doctors, appointments and other key figures."""
    return gateway.get("/admin/dashboard")


@tool(roles=ADMIN)
def get_registration_trends(period: str = "weekly") -> dict:
    """Get how many users registered over time. period: "weekly" (last 6 weeks) or "monthly" (last 6 months)."""
    return {"trends": gateway.get(f"/admin/users-registration-trends/period={period}")}


@tool(roles=ADMIN)
def get_reports() -> dict:
    """Get the platform reports used by the admin analytics page."""
    return gateway.get("/admin/reports")
