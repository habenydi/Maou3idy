import os
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.main

AGENT_DIR = Path(__file__).resolve().parent.parent


def preflight(origin: str):
    return TestClient(app.main.app).options("/chat/", headers={
        "Origin": origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
    })


def test_platform_origin_is_allowed():
    r = preflight("https://localhost:4430")
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == "https://localhost:4430"
    assert r.headers["access-control-allow-credentials"] == "true"


@pytest.mark.parametrize("origin", ["https://evil.example", "null", "https://localhost:4430.evil.example"])
def test_other_origins_are_refused(origin):
    r = preflight(origin)
    assert r.status_code == 400
    assert "access-control-allow-origin" not in r.headers


def test_wildcard_origin_refuses_to_start():
    env = {**os.environ, "CORS_ORIGINS": "https://localhost:4430,*"}
    result = subprocess.run(
        [sys.executable, "-c", "import app.core.config"],
        cwd=AGENT_DIR, env=env, capture_output=True, text=True,
    )
    assert result.returncode != 0
    assert "'*' is not allowed" in result.stderr
