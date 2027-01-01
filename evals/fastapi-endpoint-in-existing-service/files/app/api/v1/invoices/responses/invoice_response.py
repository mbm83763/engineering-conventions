from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class InvoiceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    number: str
    amount_minor: int
    currency: str
    created_at_utc: datetime
