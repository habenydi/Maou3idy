"""Doctor tools: appointments patients booked with the doctor."""

from app.api import gateway
from app.tools.registry import DOCTOR, tool


@tool(roles=DOCTOR)
def get_patient_appointments() -> dict:
    """List the appointments patients booked with the logged-in doctor, with booking id, patient, date and status."""
    return {"appointments": gateway.get("/slots/doctor/me/bookings")}


@tool(roles=DOCTOR, confirm=True)
def complete_patient_appointment(booking_id: str) -> dict:
    """Mark a patient's appointment as completed (the patient can then leave a review)."""
    return gateway.post(f"/slots/doctor/me/bookings/{booking_id}/complete")


@tool(roles=DOCTOR, confirm=True)
def cancel_patient_appointment(booking_id: str) -> dict:
    """Cancel an appointment a patient booked with the logged-in doctor. The patient is notified."""
    return gateway.post(f"/slots/doctor/me/bookings/{booking_id}/cancel")
