"""Doctor tools: the services a doctor offers."""

from app.api import gateway
from app.tools.doctor.doctor_profile import my_doctor_id
from app.tools.registry import DOCTOR, tool

NOT_A_DOCTOR = {"error": "Could not find the doctor profile of the logged-in user."}


@tool(roles=DOCTOR)
def get_my_services() -> dict:
    """List the services the logged-in doctor offers, with service id, price and duration."""
    doctor_id = my_doctor_id()
    if not doctor_id:
        return NOT_A_DOCTOR
    return {"services": gateway.get(f"/services/{doctor_id}")}


@tool(roles=DOCTOR, confirm=True)
def create_service(
    name: str,
    price: float,
    duration: int,
    category_id: str,
    description: str | None = None,
) -> dict:
    """Create a new service for the logged-in doctor.
    name: at least 3 characters. price: positive amount. duration: minutes, at least 15.
    category_id: from get_service_categories. description: optional, at most 500 characters."""
    doctor_id = my_doctor_id()
    if not doctor_id:
        return NOT_A_DOCTOR
    body = {
        "doctorId": doctor_id,
        "name": name,
        "price": price,
        "duration": duration,
        "category_id": category_id,
    }
    if description:
        body["description"] = description
    return gateway.post("/services", body)


@tool(roles=DOCTOR, confirm=True)
def update_service(
    service_id: str,
    name: str | None = None,
    price: float | None = None,
    duration: int | None = None,
    description: str | None = None,
) -> dict:
    """Change one of the logged-in doctor's services. Only pass the fields to change."""
    doctor_id = my_doctor_id()
    if not doctor_id:
        return NOT_A_DOCTOR
    body = {
        k: v
        for k, v in {
            "name": name,
            "price": price,
            "duration": duration,
            "description": description,
        }.items()
        if v is not None
    }
    if not body:
        return {"error": "Nothing to update."}
    return gateway.patch(f"/services/{doctor_id}/{service_id}", body)


@tool(roles=DOCTOR, confirm=True)
def delete_service(service_id: str) -> dict:
    """Delete one of the logged-in doctor's services."""
    doctor_id = my_doctor_id()
    if not doctor_id:
        return NOT_A_DOCTOR
    return gateway.delete(f"/services/{doctor_id}/{service_id}")
