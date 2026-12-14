"""Knowledge base (RAG over knowledge.json) and platform status."""

from app.api import gateway
from app.services.retrieval import retrieve_context
from app.tools.registry import ANYONE, tool


@tool(roles=ANYONE)
def search_knowledge(question: str) -> dict:
    """Search the platform knowledge base: how the platform works, how to register,
    how booking/cancelling/reviews work, roles, FAQ, and general information about
    medical specialities. Use it for "how do I ..." questions."""
    return {"context": retrieve_context(question)}


@tool(roles=ANYONE)
def get_platform_status() -> dict:
    """Check whether the platform services (auth, appointments, messaging) are up."""
    return gateway.get("/status")
