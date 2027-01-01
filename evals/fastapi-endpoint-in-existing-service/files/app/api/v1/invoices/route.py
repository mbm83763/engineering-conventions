from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request

from app.api.v1.invoices.manager import InvoiceManager
from app.api.v1.invoices.responses.invoice_response import InvoiceResponse
from app.core.http.auth import CurrentCustomerId, current_customer_id
from app.core.http.envelope import Envelope, Meta

ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": Envelope[None], "description": "Not authenticated"},
    404: {"model": Envelope[None], "description": "Missing, or owned by another customer"},
    422: {"model": Envelope[None], "description": "Malformed invoice id"},
}

router = APIRouter(
    prefix="/api/v1/invoices",
    tags=["invoices"],
    dependencies=[Depends(current_customer_id)],  # every route added here requires auth
)


@router.get("/{invoice_id}", responses=ERROR_RESPONSES)
async def get_invoice(
    invoice_id: UUID,
    request: Request,
    customer_id: CurrentCustomerId,
    manager: Annotated[InvoiceManager, Depends()],
) -> Envelope[InvoiceResponse]:
    invoice = await manager.get(invoice_id, customer_id)
    return Envelope[InvoiceResponse](
        data=InvoiceResponse.model_validate(invoice),
        meta=Meta(request_id=request.state.request_id),
    )
