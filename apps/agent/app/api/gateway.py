"""HTTP client for the Maou3idy API gateway.

Every request is sent *as the current user*: the user's `access_token` is
taken from the request context and forwarded as a cookie, which is exactly
what the platform's JwtGuard reads. Tools never see or pass the token.
"""

import requests

from app.core.config import settings
from app.schemas.context import get_current_token

_session = requests.Session()


def _error_message(response: requests.Response) -> str:
    """NestJS errors look like {"statusCode": 400, "message": "..." | [...]}."""
    try:
        data = response.json()
    except ValueError:
        return response.text[:300] or response.reason
    message = data.get("message") if isinstance(data, dict) else None
    if isinstance(message, list):
        return "; ".join(str(m) for m in message)
    return str(message or data)


def request(method: str, path: str, *, params: dict | None = None, body: dict | None = None):
    token = get_current_token()
    cookies = {"access_token": token} if token else None
    # Drop empty filters so the services don't receive "None" strings.
    if params:
        params = {k: v for k, v in params.items() if v is not None and v != ""}

    try:
        response = _session.request(
            method,
            f"{settings.api_gateway.rstrip('/')}/{path.lstrip('/')}",
            params=params,
            json=body,
            cookies=cookies,
            timeout=settings.time_out,
            verify=settings.verify_ssl,
        )
    except requests.Timeout:
        return {"error": "The platform did not answer in time."}
    except requests.RequestException:
        return {"error": "Unable to reach the platform."}

    if response.status_code == 401:
        return {"error": "The user is not logged in or the session expired.", "status": 401}
    if response.status_code == 403:
        return {"error": "The user is not allowed to do this.", "status": 403}
    if response.status_code >= 400:
        return {"error": _error_message(response), "status": response.status_code}

    if not response.content:
        return {"success": True}
    try:
        return response.json()
    except ValueError:
        return {"result": response.text}


def get(path: str, params: dict | None = None):
    return request("GET", path, params=params)


def post(path: str, body: dict | None = None):
    return request("POST", path, body=body)


def patch(path: str, body: dict | None = None):
    return request("PATCH", path, body=body)


def put(path: str, body: dict | None = None):
    return request("PUT", path, body=body)


def delete(path: str):
    return request("DELETE", path)
