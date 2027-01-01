"""The documented update and login, read back in a new session: a change that isn't saved shows up here."""

import asyncio
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
from argon2 import PasswordHasher
from pydantic import ValidationError
from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from documented_writes import LoginService, OrderRepository, OrderService, OrderUpdate, UserRepository, ph
from writes_setup import Base, Identity, InvalidCredentials, Order, OrderNotFound, User

OWNER = Identity(uuid4())
OLD_HASH = PasswordHasher(time_cost=1, memory_cost=8, parallelism=1).hash("right password")


@asynccontextmanager
async def database(row):
    engine = create_async_engine("sqlite+aiosqlite://")  # in memory
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    async with AsyncSession(engine, expire_on_commit=False) as session:
        session.add(row)
        await session.commit()
    yield engine
    await engine.dispose()


def update_order(body: dict, caller: Identity = OWNER):
    """Update the one order, then return what the service returned and what a new session reads."""

    async def run():
        order = Order(owner_id=OWNER.id, shipping_address={"city": "Oslo"}, notes="before")
        async with database(order) as engine:
            async with AsyncSession(engine) as session, session.begin():
                try:
                    returned = await OrderService(OrderRepository(session)).update(order.id, OrderUpdate(**body), caller)
                except OrderNotFound:
                    returned = None
            async with AsyncSession(engine) as session:
                return returned, await session.get(Order, order.id)

    return asyncio.run(run())


def log_in(password: str, email: str = "a@example.com", changed_meanwhile: str | None = None):
    """Log in, then return the error, if any, and the stored hash."""

    async def run():
        user = User(email="a@example.com", password_hash=OLD_HASH)
        async with database(user) as engine:
            error = None
            async with AsyncSession(engine) as session, session.begin():
                users = UserRepository(session)
                if changed_meanwhile:
                    read = users.get_by_email

                    async def read_then_change(address):
                        found = await read(address)
                        await users.replace_password_hash(user.id, old=OLD_HASH, new=changed_meanwhile)
                        return found

                    users.get_by_email = read_then_change
                try:
                    await LoginService(users).login(email, password)
                except InvalidCredentials as e:
                    error = e
            async with AsyncSession(engine) as session:
                return error, (await session.get(User, user.id)).password_hash

    return asyncio.run(run())


def test_an_update_is_saved_and_returned():
    returned, stored = update_order({"notes": "after", "shipping_address": {"city": "Bergen"}})
    assert (stored.notes, stored.shipping_address) == ("after", {"city": "Bergen"})
    assert (returned.notes, returned.shipping_address) == ("after", {"city": "Bergen"})
    assert inspect(returned).detached


def test_a_field_left_out_keeps_its_value_and_null_clears_it():
    _, stored = update_order({"shipping_address": None})
    assert (stored.notes, stored.shipping_address) == ("before", None)


def test_an_empty_body_changes_nothing():
    returned, stored = update_order({})
    assert returned.notes == stored.notes == "before"


@pytest.mark.parametrize("body", [{"notes": "after"}, {}])
def test_another_callers_order_is_not_found_and_not_changed(body):
    returned, stored = update_order(body, caller=Identity(uuid4()))
    assert returned is None
    assert stored.notes == "before"


def test_a_field_outside_the_schema_is_rejected():
    with pytest.raises(ValidationError):
        OrderUpdate(owner_id=str(uuid4()))


def test_a_login_saves_a_stronger_hash():
    error, stored = log_in("right password")
    assert error is None
    assert stored != OLD_HASH
    assert ph.verify(stored, "right password") and not ph.check_needs_rehash(stored)


def test_a_rehash_does_not_undo_a_password_change():
    changed = ph.hash("newer password")
    assert log_in("right password", changed_meanwhile=changed) == (None, changed)


@pytest.mark.parametrize("email", ["a@example.com", "nobody@example.com"])
def test_a_failed_login_changes_nothing(email):
    error, stored = log_in("wrong password", email=email)
    assert isinstance(error, InvalidCredentials)
    assert stored == OLD_HASH
