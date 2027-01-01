from collections.abc import Awaitable, Callable
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient

from app.api.v1.invoices.model import Invoice
from app.api.v1.invoices.service import InvoiceService


async def test_another_customers_invoice_looks_missing(
    client: AsyncClient, add_invoice: Callable[[UUID], Awaitable[Invoice]]
) -> None:
    invoice = await add_invoice(uuid4())
    headers = {"X-Customer-Id": str(uuid4()), "X-Request-ID": "same"}

    not_owned = await client.get(f"/api/v1/invoices/{invoice.id}", headers=headers)
    missing = await client.get(f"/api/v1/invoices/{uuid4()}", headers=headers)

    assert not_owned.status_code == missing.status_code == 404
    assert not_owned.json() == missing.json()


@pytest.mark.parametrize("headers", [{}, {"X-Customer-Id": ""}, {"X-Customer-Id": "' OR '1'='1"}])
async def test_missing_or_malformed_identity_is_401(
    client: AsyncClient,
    add_invoice: Callable[[UUID], Awaitable[Invoice]],
    headers: dict[str, str],
) -> None:
    invoice = await add_invoice(uuid4())

    response = await client.get(f"/api/v1/invoices/{invoice.id}", headers=headers)

    assert response.status_code == 401
    assert response.json()["data"] is None
    assert response.json()["error"]["code"] == "unauthenticated"


async def test_unexpected_error_hides_internals(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    failure = AsyncMock(side_effect=RuntimeError("SELECT * FROM invoice"))
    monkeypatch.setattr(InvoiceService, "get", failure)

    response = await client.get(
        f"/api/v1/invoices/{uuid4()}", headers={"X-Customer-Id": str(uuid4())}
    )

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert "SELECT" not in response.text
    assert "x-request-id" in response.headers
