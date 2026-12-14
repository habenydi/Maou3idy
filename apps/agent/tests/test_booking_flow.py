from conftest import call, text

BOOKING_ARGS = {"doctor_id": "d1", "service_id": "s1", "date": "2026-12-15", "start_time": "10:00"}


def propose_booking(client, script):
    script[:] = [
        call("search_doctors", speciality="Cardiology", city="Casablanca"),
        call("get_doctor_services", doctor_id="d1"),
        call("get_available_times", doctor_id="d1", service_id="s1", date="2026-12-15"),
        call("book_appointment", **BOOKING_ARGS),
        text("Dr Ahmed tomorrow 10:00. Press Confirm."),
    ]
    return client.post("/chat/", json={"message": "book me a cardiologist tomorrow 10am"}).json()


def test_booking_waits_for_confirm(client, script, platform):
    reply = propose_booking(client("TOKEN"), script)

    assert reply["pending_action"]["tool"] == "book_appointment"
    assert reply["pending_action"]["arguments"] == BOOKING_ARGS
    assert "/slots/book-service" not in platform.paths()


def test_confirm_books_with_user_cookie(client, script, platform):
    c = client("TOKEN")
    action_id = propose_booking(c, script)["pending_action"]["id"]
    script[:] = [text("Booked!")]

    reply = c.post(f"/chat/actions/{action_id}/confirm").json()

    bookings = [s for s in platform.sent if s[1] == "/slots/book-service"]
    assert len(bookings) == 1
    method, _, _, body, cookies = bookings[0]
    assert method == "POST"
    assert body == {"doctorId": "d1", "serviceId": "s1", "date": "2026-12-15", "start_time": "10:00"}
    assert cookies == {"access_token": "TOKEN"}
    assert reply["response"] == "Booked!"


def test_second_confirm_is_404(client, script):
    c = client("TOKEN")
    action_id = propose_booking(c, script)["pending_action"]["id"]
    script[:] = [text("Booked!")]
    c.post(f"/chat/actions/{action_id}/confirm")

    assert c.post(f"/chat/actions/{action_id}/confirm").status_code == 404


def test_patient_cannot_run_admin_tool(client, script, platform):
    script[:] = [call("delete_user", user_id="x"), text("I can't do that.")]

    reply = client("TOKEN").post("/chat/", json={"message": "delete user x"}).json()

    assert reply["pending_action"] is None
    assert not any(p.startswith("/admin") for p in platform.paths())


def test_other_user_cannot_confirm(client, script, platform):
    owner = client("TOKEN")
    action_id = propose_booking(owner, script)["pending_action"]["id"]

    assert client("OTHER").post(f"/chat/actions/{action_id}/confirm").status_code == 404
    assert "/slots/book-service" not in platform.paths()
    assert owner.post(f"/chat/actions/{action_id}/cancel").status_code == 200


def test_visitor_only_gets_public_tools(client, script):
    script[:] = [text("Please log in.")]

    client().post("/chat/", json={"message": "my appointments"})

    assert "search_doctors" in script.offered[-1]
    assert "get_my_appointments" not in script.offered[-1]


def test_confirm_reports_done_even_if_the_model_then_fails(client, script, platform, monkeypatch):
    """The booking ran: a model outage afterwards must not turn into an error."""
    from app.services.llm import LLMUnavailable

    c = client("TOKEN")
    action_id = propose_booking(c, script)["pending_action"]["id"]

    def model_down(*_args, **_kwargs):
        raise LLMUnavailable("overloaded")

    monkeypatch.setattr("app.services.agent.generate", model_down)
    r = c.post(f"/chat/actions/{action_id}/confirm")

    assert r.status_code == 200
    assert [p for p in platform.paths() if p == "/slots/book-service"] == ["/slots/book-service"]
    assert "book_appointment" in r.json()["response"] or "Book appointment" in r.json()["response"]
    assert r.json()["pending_action"] is None
