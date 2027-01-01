// Sends bodies around the documented limit to a real server: the connection is part of what's tested.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { serve, type ServerType } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { AppError } from './app/core/app-error';
import { bodyLimits } from './app/core/http/middleware/body-limits.middleware';

const LIMIT = 1_000;
const FILES = 4_000;
const THUMBNAILS = 2_000;
let server: ServerType;
let port = 0;
let routeRan = false;

before(async () => {
  const app = new Hono();
  app.use('*', cors({ origin: 'https://app.example' }));
  app.use('*', bodyLimits(LIMIT, { '/api/files': FILES, '/api/files/thumbnails': THUMBNAILS }));
  app.onError((err, c) => err instanceof AppError
    ? c.json({ error: { code: err.code } }, err.status)
    : c.json({ error: { code: 'internal_error' } }, 500));
  app.post('/api/unread', (c) => { routeRan = true; return c.body(null, 204); });
  app.post('*', async (c) => { routeRan = true; return c.json({ read: (await c.req.arrayBuffer()).byteLength }); });
  app.get('/health', (c) => c.text('ok'));
  server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise((resolve) => server.once('listening', resolve));
  port = (server.address() as AddressInfo).port;
});
after(() => { server.close(); });

async function post(path: string, size: number, chunked: boolean) {
  routeRan = false;
  const bytes = new Uint8Array(size);
  const body = chunked ? new Blob([bytes]).stream() : bytes;   // a stream has no Content-Length
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body, duplex: 'half', headers: { Origin: 'https://app.example' } } as RequestInit);
  return { status: r.status, body: await r.json().catch(() => null), cors: r.headers.get('Access-Control-Allow-Origin') };
}

const cases: [name: string, path: string, limit: number][] = [
  ['the default limit', '/api/notes', LIMIT],
  ["a prefix's larger limit", '/api/files', FILES],
  ['the longest prefix wins', '/api/files/thumbnails/1', THUMBNAILS],
];
for (const [name, path, limit] of cases) {
  for (const chunked of [false, true]) {
    test(`${name}${chunked ? ', chunked' : ''}`, async () => {
      assert.deepEqual(await post(path, limit, chunked), { status: 200, body: { read: limit }, cors: 'https://app.example' });
      assert.deepEqual(await post(path, limit + 1, chunked), { status: 413, body: { error: { code: 'payload_too_large' } }, cors: 'https://app.example' });
      assert.equal(routeRan, false);
    });
  }
}

test('a route that never reads the body is refused too', async () => {
  assert.equal((await post('/api/unread', LIMIT + 1, false)).status, 413);
  assert.equal(routeRan, false);
});

test('the next request on the connection works after a large body is refused', async () => {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const ask = (method: string, path: string, body?: Buffer) => new Promise<{ status?: number; reused: boolean }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, agent, method, path, headers: body ? { 'Content-Length': body.length } : {} }, (res) => {
      res.resume().on('end', () => resolve({ status: res.statusCode, reused: req.reusedSocket }));
    });
    req.on('error', reject).end(body);
  });
  assert.equal((await ask('POST', '/api/notes', Buffer.alloc(2 * 1024 * 1024))).status, 413);
  assert.deepEqual(await ask('GET', '/health'), { status: 200, reused: true });
  agent.destroy();
});
