import uuid

import pytest

from app.db.connection import SessionLocal
from app.db.model import Conversation
from conftest import text


@pytest.fixture(autouse=True)
def answers(script):
    script.extend(text("ok") for _ in range(20))


def send(c, conversation_id=None):
    return c.post("/chat/", json={"message": "hi", "conversation_id": conversation_id})


def test_returned_id_is_a_uuid_not_the_internal_id(client):
    cid = send(client("TOKEN")).json()["conversation_id"]

    row = SessionLocal().query(Conversation).filter_by(public_id=cid).one()
    assert str(uuid.UUID(cid)) == cid
    assert cid != str(row.id)
    assert row.owner_id == "u1"


def test_owner_can_continue(client):
    c = client("TOKEN")
    cid = send(c).json()["conversation_id"]
    assert send(c, cid).status_code == 200


def test_other_user_gets_404(client):
    cid = send(client("TOKEN")).json()["conversation_id"]
    assert send(client("OTHER"), cid).status_code == 404


def test_visitor_gets_404_on_owned(client):
    cid = send(client("TOKEN")).json()["conversation_id"]
    assert send(client(), cid).status_code == 404


def test_visitor_conversations_stay_visitor_only(client):
    cid = send(client()).json()["conversation_id"]
    assert send(client(), cid).status_code == 200
    assert send(client("TOKEN"), cid).status_code == 404


def test_unknown_uuid_is_404(client):
    assert send(client("TOKEN"), str(uuid.uuid4())).status_code == 404


def test_integer_id_is_422(client):
    assert send(client("TOKEN"), 1).status_code == 422
