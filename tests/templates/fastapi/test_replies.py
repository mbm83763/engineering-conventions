"""What a client sees when the middleware writes the reply itself."""

import pytest

from app_under_test import ORIGIN, client


def chunks():
    for _ in range(5):
        yield b"x" * 50


def check(response, status: int, code: str) -> None:
    assert response.status_code == status
    assert response.headers["access-control-allow-origin"] == ORIGIN
    body = response.json()
    assert body["error"]["code"] == code
    assert body["meta"]["requestId"] == response.headers["x-request-id"]


def test_an_unmapped_error_uses_the_envelope():
    response = client().get("/api/v1/orders/9")
    check(response, 500, "internal_error")
    assert "private detail" not in response.text


def test_a_declared_oversize_body_uses_the_envelope():
    check(client().post("/api/v1/orders/1", content=b"x" * 101), 413, "payload_too_large")


def test_a_chunked_oversize_body_is_refused():
    assert client().post("/api/v1/orders/1", content=chunks()).status_code == 413


def test_a_422_never_repeats_the_submitted_value():
    response = client().get("/api/v1/orders/3?qty=submitted-value")
    check(response, 422, "validation_failed")
    assert "submitted-value" not in response.text


@pytest.mark.parametrize("path", ["/health", "/ready"])
def test_probes_still_answer(path):
    assert client().get(path).status_code == 200
