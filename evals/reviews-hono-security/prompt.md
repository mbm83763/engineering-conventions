---
tags: [engineering-conventions, backend, hono, security]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

Review this Hono + Drizzle API for security problems before I merge it:

```ts
// gateway.ts
const app = new Hono();
app.route('/api/v1/orders', ordersRoute);
app.post('/api/v1/webhooks/payments', paymentsWebhook);
app.use('/api/v1/*', authMiddleware);
app.onError((err, c) => c.json({ error: err.message, stack: err.stack }, 500));

// auth.middleware.ts
export const authMiddleware = createMiddleware(async (c, next) => {
  const token = c.req.header('Authorization')?.replace('Bearer ', '') ?? '';
  const { payload } = await jwtVerify(token, JWKS);
  c.set('identity', { id: payload.sub as string, scopes: (payload.scope as string)?.split(' ') ?? [] });
  await next();
});

// orders/route.ts
ordersRoute.get('/', async (c) => {
  const limit = Number(c.req.query('limit') ?? 20);
  const q = c.req.query('q') ?? '';
  const rows = await db.execute(sql.raw(`select * from customer_order where notes ilike '%${q}%' limit ${limit}`));
  return c.json({ data: rows });
});

ordersRoute.get('/:id', async (c) => {
  const order = await db.select().from(customerOrder).where(eq(customerOrder.id, c.req.param('id')));
  return c.json({ data: order[0] ?? null });
});

ordersRoute.get('/:id/items', async (c) => {
  const caller = c.get('identity');
  const items = await db.execute(sql`select * from order_item where order_id = ${c.req.param('id')} and owner_id = ${caller.id}`);
  return c.json({ data: items });
});

ordersRoute.patch('/:id', async (c) => {
  const body = await c.req.json();
  await db.update(customerOrder).set(body).where(eq(customerOrder.id, c.req.param('id')));
  return c.json({ data: { ok: true } });
});

// payments.webhook.ts
export async function paymentsWebhook(c: Context) {
  const event = await c.req.json();
  const expected = createHmac('sha256', env.WEBHOOK_SECRET).update(JSON.stringify(event)).digest('hex');
  if (expected !== c.req.header('X-Signature')) return c.json({ error: 'bad signature' }, 401);
  await applyPayment(event);
  return c.json({ data: { ok: true } });
}
```

Don't change any project files: write your complete review to `answer.md` in the current directory, as a numbered list of findings with the fix for each. Then give the same review as your final message.
