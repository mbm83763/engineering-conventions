# Hono Setup: Gateway, Logging & Security

What a Hono service sets up once. Load it for a new service, or to change one of these parts, with
`backend-setup.md`, which has the rules. An ordinary endpoint needs only `backend-hono.md`.

## Table of contents
- [1. Gateway](#1-gateway)
- [2. Logging](#2-logging)
- [3. Security code](#3-security-code)

---

## 1. Gateway

**Registration order is execution order:** `app.use(...)` calls run top to bottom; `cors()` first.

## 2. Logging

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

- Errors are logged once, in `app.onError` (the error mapper), as `log().error({ err, error_type: err.constructor.name }, 'error.unhandled')` (`err.name` is only `Error` for many library errors). The `err` serializer above writes the stack, without the row values of a failed query.
- `app.onError` and `app.notFound` also call `c.set('errorReason', reason)` with the value from `backend-setup.md` §3: the `error.code`, or for a 422 the field paths and error types.
- Drizzle: `drizzle(client, { logger: config.env === 'local' })`.
- **Cloudflare Workers:** no pino. Use a small `log()` wrapper in `app/core/logging.ts` that writes `console.log(JSON.stringify({ ts, level, event, ...fields }))`, with the same redaction list applied before stringifying. Workers Logs indexes JSON fields.

## 3. Security code

### A02 Misconfiguration

```ts
// Hono — built-in middleware, configured once in gateway.ts
import { secureHeaders } from 'hono/secure-headers';
app.use('*', secureHeaders({ contentSecurityPolicy: CSP_DIRECTIVES }));   // first, before cors()
```

### A07 JWT validation

```ts
// Hono — jose
const { payload } = await jwtVerify(token, JWKS, {
  algorithms: env.JWT_ALGORITHMS, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, clockTolerance: 30,
});
```

### API4 Body limit

```ts
import { bodyLimit } from 'hono/body-limit';
app.use('/api/*', bodyLimit({ maxSize: 1024 * 1024 }));
```
