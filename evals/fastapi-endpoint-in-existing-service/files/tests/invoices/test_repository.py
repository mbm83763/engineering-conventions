from datetime import UTC, datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.v1.invoices.model import Invoice
from app.api.v1.invoices.repository import InvoiceRepository


async def test_edge_values_round_trip(session_factory: async_sessionmaker[AsyncSession]) -> None:
    invoice_id, customer_id = uuid4(), uuid4()
    number = "\N{RECEIPT}" * 40
    created_at = datetime(2026, 1, 2, 1, 4, 5, 678000, tzinfo=timezone(timedelta(hours=2)))
    async with session_factory.begin() as session:
        session.add(
            Invoice(
                id=invoice_id,
                customer_id=customer_id,
                number=number,
                amount_minor=2**63 - 1,
                currency="EUR",
                created_at_utc=created_at,
            )
        )

    async with session_factory() as session:
        invoice = await InvoiceRepository(session).get_owned(invoice_id, customer_id)
        assert invoice is not None
        assert invoice not in session  # detached

    assert (invoice.id, invoice.customer_id) == (invoice_id, customer_id)
    assert invoice.number == number
    assert invoice.amount_minor == 2**63 - 1
    assert invoice.currency == "EUR"
    assert invoice.created_at_utc == created_at
    assert invoice.created_at_utc.tzinfo is UTC
