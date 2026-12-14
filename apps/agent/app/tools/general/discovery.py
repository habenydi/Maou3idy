"""Public tools: finding doctors, their services and free times."""

from app.api import gateway
from app.tools.registry import ANYONE, tool


@tool(roles=ANYONE)
def search_doctors(
    speciality: str | None = None,
    city: str | None = None,
    name: str | None = None,
    min_rating: float | None = None,
    available_today: bool | None = None,
    page: int = 1,
) -> dict:
    """Search verified doctors on the platform. All filters are optional.
    speciality: medical speciality, e.g. "Cardiology" (use get_specialities for the exact list).
    city: city or location text, e.g. "Casablanca".
    name: part of the doctor's name.
    min_rating: minimum average rating from 1 to 5.
    available_today: only doctors with a free time today.
    Returns doctors with their id, which the other tools need."""
    return gateway.get("/doctor/find", {
        "speciality": speciality,
        "location": city,
        "search": name,
        "rating": min_rating,
        "availableToday": available_today,
        "page": page,
    })


@tool(roles=ANYONE)
def get_specialities() -> dict:
    """List the medical specialities that exist on the platform."""
    return {"specialities": gateway.get("/doctor/specialities")}


@tool(roles=ANYONE)
def get_doctor_profile(doctor_id: str) -> dict:
    """Get a doctor's public profile: speciality, bio, experience, languages, location, rating."""
    return gateway.get(f"/doctor/{doctor_id}")


@tool(roles=ANYONE)
def get_doctor_services(doctor_id: str) -> dict:
    """List the services a doctor offers (consultations etc.), with service id, price and duration in minutes.
    A service id is required to book an appointment."""
    return {"services": gateway.get(f"/services/{doctor_id}")}


@tool(roles=ANYONE)
def get_available_times(doctor_id: str, service_id: str, date: str) -> dict:
    """Get the start times that are still free for a doctor's service on one day.
    date: format YYYY-MM-DD."""
    return {"available": gateway.get("/slots/available", {
        "doctorId": doctor_id,
        "serviceId": service_id,
        "date": date,
    })}


@tool(roles=ANYONE)
def get_doctor_reviews(doctor_id: str) -> dict:
    """Get the ratings and reviews patients left for a doctor."""
    return {"reviews": gateway.get(f"/review/doctor/{doctor_id}")}


@tool(roles=ANYONE)
def get_service_categories() -> dict:
    """List the service categories (needed as category_id when a doctor creates a service)."""
    return {"categories": gateway.get("/categories")}
