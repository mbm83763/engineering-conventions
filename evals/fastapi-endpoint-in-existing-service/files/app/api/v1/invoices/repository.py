from typing import Annotated
from uuid import UUID

from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.invoices.model import Invoice
from app.core.db import get_session


class InvoiceRepository:
    def __init__(self, session: Annotated[AsyncSession, Depends(get_session)]) -> None:
        self.session = session

    async def get_owned(self, invoice_id: UUID, customer_id: UUID) -> Invoice | None:
        statement = select(Invoice).where(
            Invoice.id == invoice_id, Invoice.customer_id == customer_id
        )
        invoice = (await self.session.scalars(statement)).one_or_none()
        if invoice is not None:
            self.session.expunge(invoice)  # reads are detached from the session
        return invoice
