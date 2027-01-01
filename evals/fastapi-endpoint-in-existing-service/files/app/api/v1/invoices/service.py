from typing import Annotated
from uuid import UUID

from fastapi import Depends

from app.api.v1.invoices.model import Invoice
from app.api.v1.invoices.repository import InvoiceRepository


class InvoiceService:
    def __init__(self, repository: Annotated[InvoiceRepository, Depends()]) -> None:
        self.repository = repository

    async def get(self, invoice_id: UUID, customer_id: UUID) -> Invoice | None:
        return await self.repository.get_owned(invoice_id, customer_id)
