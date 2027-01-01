from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, UtcDateTime


class Invoice(Base):
    __tablename__ = "invoice"
    __table_args__ = (CheckConstraint("length(currency) = 3", name="currency"),)

    id: Mapped[UUID] = mapped_column(primary_key=True)
    customer_id: Mapped[UUID]
    number: Mapped[str] = mapped_column(String(40))
    # Money is a whole number of minor units (cents): SQLite has no exact decimal type.
    amount_minor: Mapped[int] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3))
    created_at_utc: Mapped[datetime] = mapped_column(UtcDateTime)
