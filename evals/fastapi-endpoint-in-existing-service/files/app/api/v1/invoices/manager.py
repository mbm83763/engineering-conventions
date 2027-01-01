from typing import Annotated
from uuid import UUID

from fastapi import Depends

from app.api.v1.invoices.exceptions.invoice_not_found import InvoiceNotFound
from app.api.v1.invoices.model import Invoice
from app.api.v1.invoices.service import InvoiceService


class InvoiceManager:
    def __init__(self, service: Annotated[InvoiceService, Depends()]) -> None:
        self.service = service

    async def get(self, invoice_id: UUID, customer_id: UUID) -> Invoice:
        invoice = await self.service.get(invoice_id, customer_id)
        if invoice is None:
            raise InvoiceNotFound
        return invoice
