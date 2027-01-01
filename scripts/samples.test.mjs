// Runs the 401 handler printed in references/frontend-data-layer.md §3, with a small stand-in for axios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const doc = readFileSync(new URL('../references/frontend-data-layer.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const from = doc.indexOf('export const apiClient = axios.create(');
const to = doc.indexOf('// lib/api/fetchJson.ts', from);
assert.ok(from >= 0 && to > from, 'the apiClient sample is not in frontend-data-layer.md');
const sample = stripTypeScriptTypes(doc.slice(from, to)).replace('export const', 'const');

/** The API accepts only the token `good`. `refresh` is what refreshAccessToken() does; it may set the token. */
function setup({ token = null, refresh, good = 'new' }) {
  const state = { token, requests: 0, refreshes: 0, logins: 0 };
  const axios = {
    create() {
      let onRequest, onError;
      const client = async (config) => {
        config.headers ??= {};
        onRequest(config);                       // like axios, a retry keeps the headers of the first try
        state.requests += 1;
        await config.delay?.();
        if (config.headers.Authorization === `Bearer ${good}`) return { status: 200 };
        return onError({ config, response: { status: 401 } });
      };
      client.interceptors = {
        request: { use: (f) => { onRequest = f; } },
        response: { use: (_, f) => { onError = f; } },
      };
      return client;
    },
  };
  const api = new Function('axios', 'env', 'toApiError', 'getAuthToken', 'redirectToLogin', 'refreshAccessToken', `${sample}\nreturn apiClient;`)(
    axios, {}, (e) => new Error(`api ${e.response.status}`), () => state.token,
    () => { state.logins += 1; },
    async () => { state.refreshes += 1; return refresh(state); },
  );
  return { api, state };
}
const renews = async (state) => { state.token = 'new'; return true; };
const sessionOver = async () => false;
const counts = ({ requests, refreshes, logins }) => ({ requests, refreshes, logins });

test('401 handler: an expired token is refreshed and the request retried', async () => {
  const { api, state } = setup({ token: 'old', refresh: renews });
  assert.equal((await api({})).status, 200);
  assert.deepEqual(counts(state), { requests: 2, refreshes: 1, logins: 0 });
});

test('401 handler: no token in memory (after a reload) is refreshed too', async () => {
  const { api, state } = setup({ refresh: renews });
  assert.equal((await api({})).status, 200);
  assert.deepEqual(counts(state), { requests: 2, refreshes: 1, logins: 0 });
});

for (const [name, token] of [['with a token', 'old'], ['without one, as with a cookie session', null]]) {
  test(`401 handler: a session that is over goes to login, ${name}`, async () => {
    const { api, state } = setup({ token, refresh: sessionOver });
    await assert.rejects(api({}), /api 401/);
    assert.deepEqual(counts(state), { requests: 1, refreshes: 1, logins: 1 });
  });

  test(`401 handler: requests that fail together share one refresh, ${name}`, async () => {
    const { api, state } = setup({ token, refresh: renews });
    const replies = await Promise.all([api({}), api({}), api({})]);
    assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
    assert.deepEqual(counts(state), { requests: 6, refreshes: 1, logins: 0 });
  });

  test(`401 handler: a 401 that arrives after the refresh doesn't refresh again, ${name}`, async () => {
    const { api, state } = setup({ token, refresh: renews });
    let arrive;
    const held = new Promise((resolve) => { arrive = resolve; });
    const slow = api({ delay: () => held });
    await api({});
    arrive();
    assert.equal((await slow).status, 200);
    assert.equal(state.refreshes, 1);
  });
}

test('401 handler: a second 401 is final', async () => {
  const { api, state } = setup({ token: 'old', refresh: renews, good: 'never' });
  await assert.rejects(api({}), /api 401/);
  assert.deepEqual(counts(state), { requests: 2, refreshes: 1, logins: 0 });
});

test('401 handler: a refresh that gets no answer fails the request and keeps the session', async () => {
  const { api, state } = setup({ token: 'old', refresh: async () => { throw new Error('offline'); } });
  await assert.rejects(api({}), /api 401/);
  assert.deepEqual(counts(state), { requests: 1, refreshes: 1, logins: 0 });
});
