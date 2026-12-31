// A small app on the documented middleware. run.mjs reads what it prints.
import { Hono } from 'hono';
import { requestId } from 'hono/request-id';
import { requestContext } from './app/core/http/middleware/request-context.middleware';

class AppError extends Error {
  constructor(readonly status: 401 | 404 | 422 | 503, readonly code: string, readonly reason = code) {
    super(code);
  }
}

const app = new Hono();
app.use('*', requestId({ limitLength: 64 }), requestContext());
app.use('/api/v1/*', async (c, next) => {
  if (c.req.header('X-Anonymous')) throw new AppError(401, 'unauthenticated');
  await next();
});

const orders = new Hono();
orders.get('/:id', (c) => {
  const id = c.req.param('id');
  if (id === '2') throw new AppError(404, 'order_not_found');
  if (id === '3') throw new AppError(422, 'validation_failed', 'query.qty: invalid_type');
  if (id === '9') throw new Error('private detail');
  return c.json({});
});
app.route('/api/v1/orders', orders);
app.get('/health', (c) => c.json({ status: 'ok' }));
app.get('/ready', (c) => {
  if (c.req.header('X-Unready')) throw new AppError(503, 'not_ready');
  return c.json({ status: 'ok' });
});

app.onError((err, c) => {
  const known = err instanceof AppError ? err : null;
  c.set('errorReason', known?.reason ?? 'internal_error');
  return c.json({ error: { code: known?.code ?? 'internal_error' } }, known?.status ?? 500);
});
app.notFound((c) => {
  c.set('errorReason', 'not_found');
  return c.json({ error: { code: 'not_found' } }, 404);
});

const cases: [name: string, path: string, headers?: Record<string, string>][] = [
  ['case-ok', '/api/v1/orders/1'],
  ['case-anonymous', '/api/v1/orders/1', { 'X-Anonymous': '1' }],
  ['case-missing', '/api/v1/orders/2'],
  ['case-invalid', '/api/v1/orders/3?qty=submitted-value'],
  ['case-crash', '/api/v1/orders/9'],
  ['case-unmatched', '/nope'],
  ['case-health', '/health'],
  ['case-ready', '/ready'],
  ['case-unready', '/ready', { 'X-Unready': '1' }],
];
for (const [name, path, headers] of cases) {
  const r = await app.request(path, { headers: { 'X-Request-ID': name, ...headers } });
  console.log(JSON.stringify({ reply: name, status: r.status, request_id: r.headers.get('X-Request-ID') }));
}
