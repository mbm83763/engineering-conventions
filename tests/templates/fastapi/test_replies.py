"""What a client sees, and what the log keeps, when a reply isn't the route's own."""

import io
import json
import logging

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from app.core.logging import configure_logging
from app_under_test import ORIGIN, client


def chunks():
    for _ in range(5):
        yield b"x" * 50


def check(response, status: int, code: str) -> None:
    assert response.status_code == status
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["x-content-type-options"] == "nosniff"
    body = response.json()
    assert body["error"]["code"] == code
    assert body["meta"]["requestId"] == response.headers["x-request-id"]


def test_an_unmapped_error_uses_the_envelope():
    response = client().get("/api/v1/orders/9")
    check(response, 500, "internal_error")
    assert "private detail" not in response.text


def test_a_declared_oversize_body_uses_the_envelope():
    check(client().post("/api/v1/orders/1", content=b"x" * 101), 413, "payload_too_large")


# read by the route, by a route that never matches, and by a middleware that runs before either
@pytest.mark.parametrize("path", ["/api/v1/orders/1", "/api/v1/hashed"])
def test_a_chunked_oversize_body_uses_the_envelope(path):
    check(client().post(path, content=chunks()), 413, "payload_too_large")


def test_an_upload_route_has_its_own_limit():
    http = client()
    assert http.post("/api/v1/attachments", files={"file": b"x" * 500}).json() == {"size": 500}
    check(http.post("/api/v1/attachments", files={"file": b"x" * 1001}), 413, "payload_too_large")


def test_replies_the_framework_writes_use_the_envelope():
    check(client().get("/nope"), 404, "not_found")
    wrong_method = client().delete("/api/v1/orders/1")
    check(wrong_method, 405, "method_not_allowed")
    assert "GET" in wrong_method.headers["allow"]


def test_an_http_exception_keeps_its_headers_and_hides_its_detail():
    response = client().get("/api/v1/orders/7")
    check(response, 409, "http_409")
    assert response.headers["retry-after"] == "5"
    assert "ana@example.com" not in response.text


@pytest.fixture
def logged():
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    configure_logging(level="INFO", log_format="json", service="svc", env="test", version="1.0.0")
    written = io.StringIO()
    root.handlers[0].setStream(written)
    yield lambda: [json.loads(line) for line in written.getvalue().splitlines()]
    root.handlers[:] = handlers
    root.setLevel(level)


def completed(lines: list[dict]) -> dict:
    [line] = [line for line in lines if line["event"] == "http.request.completed"]
    return line


@pytest.mark.parametrize(("send", "reason"), [
    (lambda http: http.get("/api/v1/orders/7"), "http_409"),
    (lambda http: http.patch("/api/v1/orders/1", json={"4111111111111111": 1}), "body.*: extra_forbidden"),
    (lambda http: http.patch("/api/v1/orders/1", json={"ana": 1}), "body.*: extra_forbidden"),
    (lambda http: http.patch("/api/v1/orders/1", content=chunks()), "payload_too_large"),
])
def test_the_reason_holds_nothing_the_caller_sent(logged, send, reason):
    send(client())
    assert completed(logged())["reason"] == reason


def test_a_long_422_still_has_a_reason(logged):
    client().post("/api/v1/orders/1/lines", json=[1] * 40)
    reason = completed(logged())["reason"]
    assert reason.startswith("body.0: ")
    assert len(reason) == 300


def test_a_background_task_is_not_part_of_the_duration(logged):
    client().patch("/api/v1/orders/1", json={})
    assert completed(logged())["duration_ms"] < 300


def test_a_database_error_is_logged_without_the_row(logged):
    row = {"email": "ana@example.com"}   # a variable: a stack trace prints the source line
    engine = create_engine("sqlite://")   # no hide_parameters: the filter has to hold on its own
    with engine.begin() as db:
        db.execute(text("create table users (email text primary key)"))
        db.execute(text("insert into users values (:email)"), row)
    with pytest.raises(RuntimeError) as caught, engine.begin() as db:
        try:
            db.execute(text("insert into users values (:email)"), row)
        except IntegrityError as exc:
            raise RuntimeError(f"signup failed: {exc}") from exc
    logging.getLogger("demo").error("error.unhandled", exc_info=caught.value)
    [line] = logged()
    trace = line["exc_info"]
    assert row["email"] not in json.dumps(line)
    assert "sqlalchemy.exc.IntegrityError" in trace
    assert "builtins.RuntimeError" in trace
    assert "test_a_database_error_is_logged_without_the_row" in trace   # the stack is still there


def test_a_422_never_repeats_the_submitted_value():
    response = client().get("/api/v1/orders/3?qty=submitted-value")
    check(response, 422, "validation_failed")
    assert "submitted-value" not in response.text


@pytest.mark.parametrize("path", ["/health", "/ready"])
def test_probes_still_answer(path):
    assert client().get(path).status_code == 200
