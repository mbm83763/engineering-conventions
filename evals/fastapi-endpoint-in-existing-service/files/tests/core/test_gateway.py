import logging
from typing import Literal
from uuid import uuid4

import pytest
from httpx import AsyncClient

from app.core.config import Settings
from app.gateway import create_app


@pytest.mark.parametrize("environment", ["dev", "uat", "prod"])
def test_fake_auth_cannot_start_outside_local(environment: Literal["dev", "uat", "prod"]) -> None:
    with pytest.raises(RuntimeError, match="Fake header auth"):
        create_app(Settings(environment=environment))


async def test_unknown_path_uses_the_envelope_and_security_headers(client: AsyncClient) -> None:
    response = await client.get("/nope")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "default-src 'none'" in response.headers["content-security-policy"]


async def test_request_log_has_the_route_template(
    client: AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)

    await client.get(f"/api/v1/invoices/{uuid4()}", headers={"X-Customer-Id": str(uuid4())})

    records = [r for r in caplog.records if r.getMessage() == "http.request.completed"]
    assert len(records) == 1
    fields = vars(records[0])
    assert records[0].levelno == logging.WARNING
    assert fields["route"] == "/api/v1/invoices/{invoice_id}"
    assert fields["status"] == 404
    assert fields["reason"] == "invoice_not_found"
