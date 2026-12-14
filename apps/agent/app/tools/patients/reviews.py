"""Patient tools: reviews of doctors."""

from app.api import gateway
from app.tools.registry import PATIENT, tool


@tool(roles=PATIENT)
def get_my_reviews() -> dict:
    """List the reviews the logged-in patient has written, with their review id."""
    return {"reviews": gateway.get("/review/mine")}


@tool(roles=PATIENT, confirm=True)
def create_review(doctor_id: str, rating: int, comment: str | None = None) -> dict:
    """Rate a doctor the patient has seen (one review per doctor; posting again replaces it).
    rating: whole number from 1 to 5. comment: optional, at most 1000 characters."""
    body = {"rating": rating}
    if comment:
        body["comment"] = comment
    return gateway.post(f"/review/doctor/{doctor_id}", body)


@tool(roles=PATIENT, confirm=True)
def update_review(review_id: str, rating: int | None = None, comment: str | None = None) -> dict:
    """Change the rating and/or comment of one of the patient's reviews."""
    body = {k: v for k, v in {"rating": rating, "comment": comment}.items() if v is not None}
    if not body:
        return {"error": "Nothing to update."}
    return gateway.patch(f"/review/{review_id}", body)


@tool(roles=PATIENT, confirm=True)
def delete_review(review_id: str) -> dict:
    """Delete one of the patient's reviews."""
    return gateway.delete(f"/review/{review_id}")
