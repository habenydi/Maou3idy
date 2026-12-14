"""Admin tools: doctor applications and verification.

Note: these platform routes take the doctor's *user id*, not the doctor id.
"""

from app.api import gateway
from app.tools.registry import ADMIN, tool


@tool(roles=ADMIN)
def get_doctor_applications(status: str | None = None, page: int = 1, limit: int = 10) -> dict:
    """List doctor applications with the applicant's user id.
    status: optional role filter, e.g. "PENDING_DOCTOR", "DOCTOR", "REJECTED"."""
    return gateway.get("/admin/doctor-applications", {"role": status, "page": page, "limit": limit})


@tool(roles=ADMIN)
def get_doctor_application_stats() -> dict:
    """Count doctor applications by status (pending, approved, rejected...)."""
    return gateway.get("/admin/doctor-applications/stats")


@tool(roles=ADMIN)
def get_doctor_license(user_id: str) -> dict:
    """Get the medical license document of a doctor applicant (by user id)."""
    return gateway.get(f"/admin/doctor/{user_id}/license")


@tool(roles=ADMIN, confirm=True)
def approve_doctor(user_id: str) -> dict:
    """Approve a doctor application: the user becomes a verified DOCTOR."""
    return gateway.patch(f"/admin/doctor/{user_id}/approve")


@tool(roles=ADMIN, confirm=True)
def reject_doctor(user_id: str) -> dict:
    """Reject a doctor application."""
    return gateway.patch(f"/admin/doctor/{user_id}/reject")


@tool(roles=ADMIN, confirm=True)
def suspend_doctor(user_id: str) -> dict:
    """Suspend a verified doctor (hidden from search, cannot take bookings)."""
    return gateway.patch(f"/admin/doctor/{user_id}/suspend")


@tool(roles=ADMIN, confirm=True)
def activate_doctor(user_id: str) -> dict:
    """Re-activate a suspended doctor."""
    return gateway.patch(f"/admin/doctor/{user_id}/activate")
