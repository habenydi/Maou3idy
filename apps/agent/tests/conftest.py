"""Test harness: the platform and Gemini are replaced by scripted fakes.

Settings are read from the environment when `app` is first imported, so
the environment is set here, before any `app` import.
"""

import json
import os
import tempfile
from types import SimpleNamespace

_DB_DIR = tempfile.mkdtemp(prefix="agent-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_DIR}/test.db"
os.environ["API_GATEWAY"] = "http://gw"
os.environ["GEMINI_API_KEY"] = "test"
os.environ["CORS_ORIGINS"] = "https://localhost:4430,http://localhost:5500"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from google.genai import types  # noqa: E402

import app.api.gateway as gateway  # noqa: E402
import app.main  # noqa: E402
import app.services.agent as agent  # noqa: E402
from app.db.connection import Base, engine  # noqa: E402

Base.metadata.create_all(engine)


class _Response:
    def __init__(self, status: int, data):
        self.status_code = status
        self._data = data
        self.content = json.dumps(data).encode()
        self.text = self.content.decode()
        self.reason = ""

    def json(self):
        return self._data


class FakePlatform:
    """Stands in for the API gateway. Records every request it receives."""

    def __init__(self):
        self.users = {
            "TOKEN": {"sub": "u1", "role": "USER", "name": "Sara"},
            "OTHER": {"sub": "u2", "role": "USER", "name": "Omar"},
        }
        self.routes: dict[str, tuple[int, object]] = {}
        self.sent: list[tuple] = []

    def request(self, method, url, params=None, json=None, cookies=None, **_):
        path = url.replace("http://gw", "")
        self.sent.append((method, path, params, json, cookies))
        token = (cookies or {}).get("access_token")
        if token not in self.users:
            return _Response(401, {"message": "You are not logged in"})
        if path == "/auth/me":
            return _Response(200, self.users[token])
        status, data = self.routes.get(path, (200, {}))
        return _Response(status, data)

    def paths(self) -> list[str]:
        return [path for _, path, *_ in self.sent]


def call(name: str, **args):
    """A scripted model turn that calls one tool."""
    fc = types.FunctionCall(name=name, args=args)
    content = types.Content(role="model", parts=[types.Part(function_call=fc)])
    return SimpleNamespace(function_calls=[fc], text=None, candidates=[SimpleNamespace(content=content)])


def text(answer: str):
    """A scripted model turn that answers in plain text."""
    return SimpleNamespace(function_calls=None, text=answer, candidates=[])


class Script(list):
    """Model replies consumed in order; also records the tools offered each turn."""

    def __init__(self):
        super().__init__()
        self.offered: list[list[str]] = []

    def generate(self, contents, system_prompt=None, tools=None):
        self.offered.append(sorted(f.__name__ for f in tools or []))
        return self.pop(0)


@pytest.fixture
def platform(monkeypatch):
    fake = FakePlatform()
    monkeypatch.setattr(gateway._session, "request", fake.request)
    return fake


@pytest.fixture
def script(monkeypatch):
    fake = Script()
    monkeypatch.setattr(agent, "generate", fake.generate)
    return fake


@pytest.fixture
def client(platform, script):
    def make(token: str | None = None) -> TestClient:
        c = TestClient(app.main.app)
        if token:
            c.cookies.set("access_token", token)
        return c

    return make
