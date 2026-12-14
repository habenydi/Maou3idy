"""Doctor tools: own doctor profile."""

from app.api import gateway
from app.tools.registry import DOCTOR, tool


def my_doctor_id() -> str | None:
    """The doctor id (not the user id) of the logged-in doctor."""
    profile = gateway.get("/doctor/me")
    return profile.get("id") if isinstance(profile, dict) else None


@tool(roles=DOCTOR)
def get_my_doctor_profile() -> dict:
    """Get the logged-in doctor's own doctor profile (speciality, bio, experience, languages, location)."""
    return gateway.get("/doctor/me")


@tool(roles=DOCTOR, confirm=True)
def update_my_doctor_profile(
    speciality: str | None = None,
    bio: str | None = None,
    experience: int | None = None,
    languages: list[str] | None = None,
) -> dict:
    """Update the logged-in doctor's professional info. Only pass the fields to change.
    experience: years of experience. languages: e.g. ["Arabic", "French"]."""
    body = {
        k: v
        for k, v in {
            "speciality": speciality,
            "bio": bio,
            "experience": experience,
            "languages": languages,
        }.items()
        if v is not None
    }
    if not body:
        return {"error": "Nothing to update."}
    return gateway.patch("/doctor/professional-info", body)
