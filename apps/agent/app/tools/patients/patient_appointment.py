"""Patient tools: booking and managing own appointments."""

from app.api import gateway
from app.tools.registry import DOCTOR, PATIENT, tool

# Doctors can also book with other doctors (the platform only forbids booking yourself).
CAN_BOOK = (PATIENT, DOCTOR)


@tool(roles=CAN_BOOK, confirm=True)
def book_appointment(doctor_id: str, service_id: str, date: str, start_time: str) -> dict:
    """Book an appointment for the logged-in user.
    Before calling it, get the service_id with get_doctor_services and check the
    time is free with get_available_times.
    date: YYYY-MM-DD. start_time: HH:MM (24h)."""
    return gateway.post("/slots/book-service", {
        "doctorId": doctor_id,
        "serviceId": service_id,
        "date": date,
        "start_time": start_time,
    })


@tool(roles=CAN_BOOK)
def get_my_appointments() -> dict:
    """List the logged-in user's appointments (upcoming and past) with their booking id and status."""
    return {"appointments": gateway.get("/slots/me/bookings")}


@tool(roles=CAN_BOOK)
def get_my_next_appointment() -> dict:
    """Get the logged-in user's next upcoming appointment."""
    return gateway.get("/slots/me/next")


@tool(roles=CAN_BOOK, confirm=True)
def cancel_my_appointment(booking_id: str) -> dict:
    """Cancel one of the logged-in user's appointments. Get booking_id from get_my_appointments."""
    return gateway.post(f"/slots/me/bookings/{booking_id}/cancel")
