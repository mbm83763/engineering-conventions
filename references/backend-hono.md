# Backend Stack File: Hono (TypeScript)

Only what is specific to this stack: names, gateway, database types, logging setup
and security code. The rules themselves are in `backend-architecture.md`,
`backend-database.md`, `backend-logging.md` and `security-web-api.md`; load this file
with whichever of them the task needs. The four stack files share the same section
numbers.

## Table of contents
1. [Structure and gateway](#1-structure-and-gateway)
2. [Database types](#2-database-types)
3. [Logging](#3-logging)
4. [Security code](#4-security-code)
- [Flags](#flags)

---

## 1. Structure and gateway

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
| Middleware order | Registration order = execution order: `app.use(...)` calls run top to bottom; `cors()` first |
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

`pino` on Node/Bun, with Hono's built-in `requestId()` middleware and `AsyncLocalStorage` for context. Usage is `log().info({ ...fields }, 'event.name')` — **fields first, event name second** (pino's argument order).

```ts
// app/core/logging.ts
import { AsyncLocalStorage } from 'node:async_hooks';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import pino, { type Logger } from 'pino';
import { config } from './config';

// DrizzleQueryError puts the bound parameters (an email, a password hash) in its message, its stack
// and `params`; the driver error below it can name the value too. Keep the type, code and stack frames.
const withoutRowValues = (err: Error) => {
  let query: DrizzleQueryError | undefined, cause: unknown = err;
  for (let depth = 0; cause instanceof Error && depth < 10; depth++, cause = cause.cause) {
    if (cause instanceof DrizzleQueryError) query ??= cause;
  }
  if (!query) return pino.stdSerializers.err(err);
  const { stack = '', message } = err;
  const code = (query.cause as { code?: string } | undefined)?.code;   // SQLSTATE, e.g. 23505
  return { type: err.constructor.name, code, stack: stack.includes(message) ? stack.slice(stack.indexOf(message) + message.length) : undefined };
};

export const rootLogger = pino({
  serializers: { err: withoutRowValues },
  level: config.logLevel,
  messageKey: 'event',
  base: { service: config.service, env: config.env, version: config.version },
  timestamp: () => `,"ts":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ level: label }) },
  redact: {   // security-errors-logging.md §7 never-log list
    paths: ['password', 'otp', 'token', 'access_token', 'refresh_token', 'secret', 'card_number', 'cvv',
            '*.password', '*.token', '*.secret', 'headers.authorization', 'headers.cookie'],
    censor: '***',
  },
  transport: config.logFormat === 'pretty' ? { target: 'pino-pretty' } : undefined,
});

const store = new AsyncLocalStorage<Logger>();
export const log = (): Logger => store.getStore() ?? rootLogger;
export const withLogger = <T>(logger: Logger, fn: () => Promise<T>) => store.run(logger, fn);
```

```ts
// app/core/http/middleware/request-context.middleware.ts
import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';   // Hono 5 removed c.req.routePath
import { rootLogger, withLogger } from '../../logging';

declare module 'hono' {
  interface ContextVariableMap { errorReason?: string }   // set by the error mapper, logged here
}
const PROBES = new Set(['/health', '/ready']);

export const requestContext = (): MiddlewareHandler => async (c, next) => {
  const logger = rootLogger.child({ request_id: c.get('requestId') });
  const start = performance.now();
  await withLogger(logger, async () => {
    let status = 500;
    try {
      await next();
      status = c.res.status;
    } finally {
      const matched = routePath(c, -1);   // the handler's template; a wildcard means only middleware matched
      const route = matched.endsWith('*') ? 'unmatched' : matched;
      if (!PROBES.has(route) || status >= 400) {   // a failing probe is worth a line
        const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        logger[level](
          { method: c.req.method, route, status, duration_ms: Math.round(performance.now() - start),
            reason: status >= 400 ? c.get('errorReason') : undefined },   // pino drops undefined fields
          'http.request.completed',
        );
      }
    }
  });
};

// app/gateway.ts — after secureHeaders() (§4, A02) and cors(): a reply written before cors() runs has no CORS headers
import { cors } from 'hono/cors';
import { requestId } from 'hono/request-id';
app.use('*', cors(corsOptions));                                   // backend-setup.md §2
app.use('*', requestId({ limitLength: 64 }), requestContext());  // requestId echoes X-Request-Id
```

```ts
// Usage in a feature
log().info({ order_id: order.id, outcome: 'captured' }, 'order.payment.captured');
log().warn({ provider: 'stripe', attempt, status, duration_ms }, 'payments.call.retry');
```

- **Don't:** `` log().info(`captured ${order.id}`) `` or `console.log(...)`.
- Errors are logged once, in `app.onError` (the error mapper), as `log().error({ err, error_type: err.constructor.name }, 'error.unhandled')` (`err.name` is only `Error` for many library errors). The `err` serializer above writes the stack, without the row values of a failed query.
- `app.onError` and `app.notFound` also call `c.set('errorReason', reason)` with the value from `backend-setup.md` §3: the `error.code`, or for a 422 the field paths and error types.
- Drizzle: `drizzle(client, { logger: config.env === 'local' })`.
- **Cloudflare Workers:** no pino. Use a small `log()` wrapper in `app/core/logging.ts` that writes `console.log(JSON.stringify({ ts, level, event, ...fields }))`, with the same redaction list applied before stringifying. Workers Logs indexes JSON fields.

### 3.1 Testing logs

```ts
const lines: Record<string, unknown>[] = [];
const testLogger = pino({ messageKey: 'event' }, { write: (s: string) => lines.push(JSON.parse(s)) });
await withLogger(testLogger, () => service.capture(orderId));
expect(lines).toContainEqual(expect.objectContaining({ event: 'order.payment.captured', order_id: orderId }));
```

## 4. Security code

The rules for each ID are in `security-web-api.md`, and the Flags in `backend-flags.md` §4.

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

### A02 Misconfiguration

```ts
// Hono — built-in middleware, configured once in gateway.ts
import { secureHeaders } from 'hono/secure-headers';
app.use('*', secureHeaders({ contentSecurityPolicy: CSP_DIRECTIVES }));   // first, before cors()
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

### A07 JWT validation

```ts
// Hono — jose
const { payload } = await jwtVerify(token, JWKS, {
  algorithms: env.JWT_ALGORITHMS, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, clockTolerance: 30,
});
```

### API3 Mass assignment

```ts
// Zod 4 — z.strictObject rejects unknown keys (replaces the deprecated .strict())
const OrderUpdate = z.strictObject({
  shippingAddress: Address.optional(),
  notes: z.string().max(500).optional(),
});
```

### API4 Bounded collections and bodies

```ts
const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().optional() });
import { bodyLimit } from 'hono/body-limit';
app.use('/api/*', bodyLimit({ maxSize: 1024 * 1024 }));
```

---

## Flags

- Drizzle: `numeric` turned into a JS `number`; `text({ enum })` with no CHECK.
- Hono `route` read from `c.req.routePath` (removed in Hono 5, so the field silently disappears)
