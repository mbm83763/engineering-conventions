from collections.abc import Awaitable, Callable
from uuid import UUID, uuid4

from httpx import AsyncClient

from app.api.v1.invoices.model import Invoice


async def test_owner_gets_their_invoice(
    client: AsyncClient, add_invoice: Callable[[UUID], Awaitable[Invoice]]
) -> None:
    customer_id = uuid4()
    invoice = await add_invoice(customer_id)

    response = await client.get(
        f"/api/v1/invoices/{invoice.id}",
        headers={"X-Customer-Id": str(customer_id), "X-Request-ID": "req-1"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "data": {
            "id": str(invoice.id),
            "number": "INV-001",
            "amount_minor": 9999,
            "currency": "EUR",
            "created_at_utc": "2026-01-02T03:04:05Z",
        },
        "meta": {"requestId": "req-1"},
        "error": None,
    }


async def test_unknown_invoice_is_404(client: AsyncClient) -> None:
    response = await client.get(
        f"/api/v1/invoices/{uuid4()}", headers={"X-Customer-Id": str(uuid4())}
    )

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "invoice_not_found"


async def test_malformed_invoice_id_is_422_and_not_echoed(client: AsyncClient) -> None:
    response = await client.get(
        "/api/v1/invoices/not-a-uuid", headers={"X-Customer-Id": str(uuid4())}
    )

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_failed"
    assert error["details"][0]["loc"] == ["path", "invoice_id"]
    assert "not-a-uuid" not in response.text
