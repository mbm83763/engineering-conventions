# Backend Stack File: Hono (TypeScript)

Only what is specific to this stack: names, database types, logging and
security code. The rules themselves are in `backend-architecture.md`,
`backend-database.md`, `backend-logging.md` and `security-web-api.md`; load this file
with whichever of them the task needs. The four stack files share the same section
numbers.

What a service sets up once is in `backend-hono-setup.md`: the middleware order, the logger and its
middleware, security headers, JWT checks and the body limit. For a review, the Flags are in
`backend-flags.md` §7.

## Table of contents
1. [Structure](#1-structure)
2. [Database types](#2-database-types)
3. [Logging](#3-logging)
4. [Security code](#4-security-code)

---

## 1. Structure

| Concern | Hono (TypeScript) |
|---|---|
| File extension | `.ts` |
| Root folders | `app/` (or `src/app/`) |
| `model` file | Drizzle ORM schema |
| `schema/` | Zod / Valibot schemas |
| `repository` file | Drizzle query builder |
| Migrations | Drizzle Kit |
| Dependency injection | manual constructor injection or a lightweight DI container |
| Exceptions | Classes extending a base error |
| `manager` naming convention | `manager.ts` |
| `repository.proxy` naming | `repository.proxy.ts` |
| `state-machine` naming | `state-machine.ts` |
| Tests | `tests/<feature_name>/*.test.ts`, Vitest |

## 2. Database types

The Drizzle side of the type table in `backend-database.md` §3:

| Kind | Drizzle |
|---|---|
| Timestamp (always UTC) | `timestamp({ withTimezone: true, mode: 'date' })` |
| Text | `varchar` / `text` |
| Money / exact amounts | `numeric({ precision: 19, scale: 4 })` → **`string`** (never `mode: 'number'`) |
| Boolean | `boolean` |
| Enum / status | `text({ enum: [...] })` **+ a `check()`** — the enum option is type-only |
| UUID | `uuid` |
| JSON | `jsonb` |

**Drizzle.**
- Repository signatures use `typeof order.$inferSelect` and `$inferInsert` (or a `Pick` of them), never a hand-written interface that can drift from the table.
- `numeric` comes back as a `string` so precision survives. Keep it a string (or a decimal library) end to end; never `Number(amount)`, and never `mode: 'number'` for money.
- `text({ enum: [...] })` narrows the TypeScript type but creates no CHECK and checks no runtime value. Add the constraint yourself (or use `pgEnum`):

  ```ts
  export const order = pgTable('order', {
    status: text({ enum: ['pending', 'paid'] }).notNull(),
  }, (t) => [check('CK_order_status', sql`${t.status} in ('pending', 'paid')`)]);
  ```

## 3. Logging

`pino` on Node/Bun, with Hono's built-in `requestId()` middleware and `AsyncLocalStorage` for context, set up once (code: `backend-hono-setup.md` §2). Usage is `log().info({ ...fields }, 'event.name')` — **fields first, event name second** (pino's argument order).

```ts
// Usage in a feature
log().info({ order_id: order.id, outcome: 'captured' }, 'order.payment.captured');
log().warn({ provider: 'stripe', attempt, status, duration_ms }, 'payments.call.retry');
```

- **Don't:** `` log().info(`captured ${order.id}`) `` or `console.log(...)`.
- Errors are logged once, in `app.onError` (the error mapper). A feature throws them and doesn't log them.

### 3.1 Testing logs

```ts
const lines: Record<string, unknown>[] = [];
const testLogger = pino({ messageKey: 'event' }, { write: (s: string) => lines.push(JSON.parse(s)) });
await withLogger(testLogger, () => service.capture(orderId));
expect(lines).toContainEqual(expect.objectContaining({ event: 'order.payment.captured', order_id: orderId }));
```

## 4. Security code

The rules for each ID are in `security-web-api.md`. A02, A07 and the body limit of API4 are in
`backend-hono-setup.md` §3.

### A01 Broken access control

```ts
// gateway.ts — auth runs before any feature router is mounted
app.use('/api/v1/*', authMiddleware);
app.route('/api/v1/orders', ordersRoute);

// orders/route.ts
ordersRoute.get('/:id', requireScope('orders:read'), async (c) => {
  const caller = c.get('identity'); // set by authMiddleware, never parsed from the body
  const id = z.uuid().safeParse(c.req.param('id'));
  if (!id.success) throw new OrderNotFound(); // otherwise PostgreSQL rejects the text and the caller gets a 500
  return c.json(envelope(await manager.get(id.data, caller)));
});
```

### A05 SQL injection

```ts
// Hono + Drizzle
// unsafe
await db.execute(sql.raw(`select * from orders where ref = '${ref}'`));
// safe — builder, or the sql tag (interpolations become bound parameters)
await db.select().from(orders).where(eq(orders.ref, ref));
await db.execute(sql`select * from orders where ref = ${ref}`);
```

### API3 Mass assignment

```ts
// Zod 4 — z.strictObject rejects unknown keys (replaces the deprecated .strict())
const OrderUpdate = z.strictObject({
  shippingAddress: Address.optional(),
  notes: z.string().max(500).optional(),
});
```

### API4 Bounded collections

```ts
const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().optional() });
```
