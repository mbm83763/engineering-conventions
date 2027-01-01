# Backend Stack File: FastAPI (Python)

Only what is specific to this stack: names, database types, logging and
security code. The rules themselves are in `backend-architecture.md`,
`backend-database.md`, `backend-logging.md` and `security-web-api.md`; load this file
with whichever of them the task needs. The four stack files share the same section
numbers.

What a service sets up once is in `backend-fastapi-setup.md`: the gateway and its middleware,
`UtcDateTime`, the engine, JWT checks and the body limit. For a review, the Flags are in
`backend-flags.md` §3.

## Table of contents
- [1. Structure](#1-structure)
- [2. Database types](#2-database-types)
- [3. Logging](#3-logging)
- [4. Security code](#4-security-code)

---

## 1. Structure

| Concern | FastAPI (Python) |
|---|---|
| File extension | `.py` |
| Root folders | `app/` |
| `model` file | SQLAlchemy model or SQLModel class |
| `schema/` | Pydantic models |
| `repository` file | SQLAlchemy session queries |
| Migrations | Alembic |
| Dependency injection | FastAPI's `Depends()` |
| Exceptions | Classes extending a base exception |
| `manager` naming convention | `manager.py` |
| `repository.proxy` naming | `repository_proxy.py` |
| `state-machine` naming | `state_machine.py` |
| Tests | `tests/<feature_name>/test_*.py`, pytest |
| Hosting variant | **Azure Functions** instead of FastAPI → `backend-function-apps.md` |

## 2. Database types

The SQLAlchemy side of the type table in `backend-database.md` §3:

| Kind | SQLAlchemy |
|---|---|
| Timestamp (always UTC) | `UtcDateTime` decorator (below) — never plain `DateTime` on SQL Server |
| Text | `String(n)` / `Unicode(n)` |
| Money / exact amounts | `Numeric(19, 4)` → `Decimal` |
| Boolean | `Boolean` |
| Enum / status | `Enum(StrEnum, native_enum=False, values_callable=...)` (below) |
| UUID | `Uuid` |
| JSON | `JSON` |

**SQLAlchemy (2.0 style only).** Models use `DeclarativeBase` +
`Mapped[T]` + `mapped_column()`; queries use `select()` with
`session.scalars()` / `session.execute()`. Legacy `Column()` attributes
and `session.query()` are typed `Any`, so mypy strict checks nothing that
flows through them.

- **Timestamps:** every timestamp column uses the `UtcDateTime` decorator in `app/core/db_types.py` (code: `backend-fastapi-setup.md` §2). Plain `DateTime` creates the wrong type on SQL Server and reads back naive.

- **Enums:** `Enum(OrderStatus)` stores the member **name** (`PAID`), not its value (`paid`). The house form stores the value, adds the CHECK, and gives it its house name:

  ```python
  status: Mapped[OrderStatus] = mapped_column(
      Enum(OrderStatus, native_enum=False, length=32, create_constraint=True,
           validate_strings=True, values_callable=lambda e: [m.value for m in e],
           name="CK_order_status"),
  )
  ```

- **Raw SQL** (`text()`) returns untyped rows. Map each row into the read DTO inside the repository (`OrderSummary(**row._mapping)` into a Pydantic model or dataclass), never return the `Row`.
- **Row values stay out of errors.** A driver's message can name the value, as in PostgreSQL's `Key (email)=(…) already exists`, so the repository turns an expected `IntegrityError` into the feature's own exception (`raise EmailTaken() from None`).

## 3. Logging

Feature modules use `logger = logging.getLogger(__name__)` and pass fields in `extra=`, matching the examples in the security files.

```python
# Usage in a feature
logger.info("audit.result.saved", extra={"correlation_id": cid, "framework": fw.version, "overall_score": score})
logger.warning("judge.call.retry", extra={"attempt": attempt, "status": exc.status_code, "duration_ms": ms})
```

- **Don't:** `logger.info(f"saved {cid}")`, or `logger.info("saved %s", cid)` for event data — the value ends up in the message, not a field.
- `logger.exception(...)` appears only in the error mapper, and for unmapped errors in the request-context middleware.
- **The setup** (JSON formatter, request-context middleware, log tests, Application Insights) is in `backend-fastapi-logging.md`. Load it only to create or change that setup.

## 4. Security code

The rules for each ID are in `security-web-api.md`. A02, A07 and the body limit of API4 are in
`backend-fastapi-setup.md` §3.

### A01 Broken access control

```python
# unsafe — fetch by ID alone; any authenticated caller reads any order
@router.get("/orders/{order_id}")
async def get_order(order_id: UUID, repo: OrderRepository = Depends()):
    return await repo.get(order_id)

# safe — scope required, identity from the auth dependency, owner-scoped query
router = APIRouter(dependencies=[Depends(current_identity)])  # deny by default for the whole router

@router.get("/orders/{order_id}", response_model=Envelope[OrderResponse])
async def get_order(
    order_id: UUID,
    caller: Identity = Security(current_identity, scopes=["orders:read"]),
    manager: OrderManager = Depends(),
):
    return envelope(await manager.get(order_id, caller=caller))

# repository.py
async def get_owned(self, order_id: UUID, owner_id: UUID) -> Order | None:
    stmt = select(Order).where(Order.id == order_id, Order.owner_id == owner_id)
    order = (await self.session.execute(stmt)).scalar_one_or_none()
    if order is not None:
        self.session.expunge(order)  # reads are detached (backend-architecture.md → repository)
    return order

# manager.py — None means "not found", whether it doesn't exist or isn't yours
order = await self.service.get(order_id, owner_id=caller.id)  # service.get returns repo.get_owned(...)
if order is None:
    raise OrderNotFound(order_id)  # statusCode 404
```

### A05 SQL injection

```python
# FastAPI / SQLAlchemy
# unsafe
await session.execute(text(f"SELECT * FROM cards WHERE customer_id = '{customer_id}'"))
# safe
await session.execute(text("SELECT * FROM cards WHERE customer_id = :cid"), {"cid": customer_id})
stmt = select(Card).where(Card.customer_id == customer_id)

# LIKE with escaping
stmt = select(Customer).where(Customer.name.contains(q, autoescape=True))

# dynamic sort — allow-list, not interpolation
class OrderSort(StrEnum):
    created_at = "created_at"
    total = "total"
SORT_COLUMNS = {OrderSort.created_at: Order.created_at, OrderSort.total: Order.total}
stmt = stmt.order_by(SORT_COLUMNS[params.sort].desc() if params.desc else SORT_COLUMNS[params.sort])
```

### API3 Mass assignment

```python
# Pydantic — one schema per operation, unknown fields rejected
class OrderUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shipping_address: Address | None = None
    notes: str | None = Field(default=None, max_length=500)
    # no status, owner_id, total — those change only through their own flows

# unsafe — copies whatever the schema lets through; and the row is detached, so nothing is saved
for k, v in body.model_dump().items():
    setattr(order, k, v)

# safe — a typed patch, written by one owner-scoped UPDATE
class OrderPatch(TypedDict, total=False):  # the only columns this path can write
    shipping_address: AddressData | None   # a TypedDict: the shape of the JSON column
    notes: str | None

# service.py
async def update(self, order_id: UUID, body: OrderUpdate, caller: Identity) -> Order:
    patch = cast(OrderPatch, body.model_dump(exclude_unset=True))  # a field the caller left out isn't reset to null
    if patch:  # {} is a valid body, but an UPDATE with no columns is a SQL error
        await self.repo.update_owned(order_id, caller.id, patch)
    order = await self.repo.get_owned(order_id, owner_id=caller.id)
    if order is None:
        raise OrderNotFound(order_id)
    return order

# repository.py
async def update_owned(self, order_id: UUID, owner_id: UUID, patch: OrderPatch) -> None:
    stmt = update(Order).where(Order.id == order_id, Order.owner_id == owner_id).values(**patch)
    await self.session.execute(stmt)
```

### API4 Bounded collections

```python
@router.get("/orders")
async def list_orders(limit: int = Query(20, ge=1, le=100), cursor: str | None = None): ...
```
