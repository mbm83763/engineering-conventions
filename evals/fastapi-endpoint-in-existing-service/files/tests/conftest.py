from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.v1.invoices.model import Invoice
from app.core.config import Settings
from app.gateway import create_app, lifespan


@pytest.fixture
async def app() -> AsyncIterator[FastAPI]:
    """The real app with its own in-memory database. httpx doesn't run the lifespan itself."""
    application = create_app(Settings(environment="local"))
    async with lifespan(application):
        yield application


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[AsyncClient]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


@pytest.fixture
def session_factory(app: FastAPI) -> async_sessionmaker[AsyncSession]:
    factory: async_sessionmaker[AsyncSession] = app.state.session_factory
    return factory


@pytest.fixture
def add_invoice(
    session_factory: async_sessionmaker[AsyncSession],
) -> Callable[[UUID], Awaitable[Invoice]]:
    async def add(customer_id: UUID) -> Invoice:
        invoice = Invoice(
            id=uuid4(),
            customer_id=customer_id,
            number="INV-001",
            amount_minor=9999,
            currency="EUR",
            created_at_utc=datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC),
        )
        async with session_factory.begin() as session:
            session.add(invoice)
        return invoice

    return add
