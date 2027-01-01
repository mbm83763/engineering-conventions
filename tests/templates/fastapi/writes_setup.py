"""What the update and login samples take for granted: models, identities and the empty classes around them."""

from dataclasses import dataclass
from typing import TypedDict, cast
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import JSON, String, Uuid, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Order(Base):
    __tablename__ = "order"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    owner_id: Mapped[UUID] = mapped_column(Uuid)
    shipping_address: Mapped[dict[str, str] | None] = mapped_column(JSON(none_as_null=True))
    notes: Mapped[str | None] = mapped_column(String(500))


class User(Base):
    __tablename__ = "user"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(320))
    password_hash: Mapped[str] = mapped_column(String(255))


class Address(BaseModel):
    city: str


class AddressData(TypedDict):
    city: str


@dataclass
class Identity:
    id: UUID


class OrderNotFound(Exception):
    pass


class InvalidCredentials(Exception):
    pass


class Repository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session


class UserRepositoryBase(Repository):
    async def get_by_email(self, email: str) -> User | None:
        user = (await self.session.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if user is not None:
            self.session.expunge(user)
        return user


class OrderServiceBase:
    def __init__(self, repo) -> None:
        self.repo = repo


class LoginServiceBase:
    def __init__(self, users) -> None:
        self.users = users


__all__ = [name for name in dir() if not name.startswith("__")]
