"""Demo data, so the API has something to return. Local only."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.v1.invoices.model import Invoice

DEMO_CUSTOMER_ID = UUID("11111111-1111-1111-1111-111111111111")
DEMO_INVOICE_ID = UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")


async def seed_demo_data(session_factory: async_sessionmaker[AsyncSession]) -> None:
    async with session_factory.begin() as session:
        session.add(
            Invoice(
                id=DEMO_INVOICE_ID,
                customer_id=DEMO_CUSTOMER_ID,
                number="DEMO-001",
                amount_minor=12550,
                currency="EUR",
                created_at_utc=datetime.now(UTC),
            )
        )
