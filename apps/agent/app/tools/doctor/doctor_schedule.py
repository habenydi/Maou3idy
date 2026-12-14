"""Doctor tools: working slots (availability)."""

from app.api import gateway
from app.tools.registry import DOCTOR, tool


@tool(roles=DOCTOR)
def get_my_slots() -> dict:
    """List the logged-in doctor's working slots with their id, date, times and status."""
    return {"slots": gateway.get("/slots/me")}


@tool(roles=DOCTOR, confirm=True)
def create_working_slots(start_date: str, number_of_days: int, shifts: list[dict]) -> dict:
    """Open working time for the logged-in doctor on several consecutive days.
    start_date: YYYY-MM-DD, first day.
    number_of_days: how many days starting from start_date (at least 1).
    shifts: the same daily shifts for each day, e.g.
      [{"start_hour": "09:00", "end_hour": "12:00"}, {"start_hour": "14:00", "end_hour": "18:00"}]"""
    return gateway.post("/slots/generate", {
        "start_date": start_date,
        "number_of_days": number_of_days,
        "shifts": [
            {"start_hour": s.get("start_hour"), "end_hour": s.get("end_hour")}
            for s in shifts
        ],
    })


@tool(roles=DOCTOR, confirm=True)
def update_slot(
    slot_id: str,
    date: str | None = None,
    start_time: str | None = None,
    end_time: str | None = None,
) -> dict:
    """Move or resize one of the doctor's slots. date: YYYY-MM-DD, times: HH:MM."""
    body = {
        k: v
        for k, v in {"date": date, "start_time": start_time, "end_time": end_time}.items()
        if v
    }
    if not body:
        return {"error": "Nothing to update."}
    return gateway.patch(f"/slots/{slot_id}", body)


@tool(roles=DOCTOR, confirm=True)
def delete_slot(slot_id: str) -> dict:
    """Delete one of the doctor's slots (block that time)."""
    return gateway.delete(f"/slots/{slot_id}")


@tool(roles=DOCTOR, confirm=True)
def release_slot(slot_id: str) -> dict:
    """Make a booked slot free again."""
    return gateway.post(f"/slots/{slot_id}/release")
