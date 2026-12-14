"""Importing this module registers every tool in app.tools.registry.TOOLS."""

from app.tools.admin import admin_analytics, admin_audit, admin_users, admin_verification  # noqa: F401
from app.tools.doctor import doctor_appointment, doctor_profile, doctor_schedule, doctor_service  # noqa: F401
from app.tools.general import account, discovery, knowledge  # noqa: F401
from app.tools.patients import patient_appointment, reviews  # noqa: F401
from app.tools.registry import TOOLS, Tool, tools_for_role  # noqa: F401
