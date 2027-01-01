#!/usr/bin/env node
/**
 * run.mjs: runs the request-log code printed in references/backend-<stack>.md
 * (backend-function-apps.md for `functions`). For `fastapi` it also runs the samples that
 * update an order and log a user in, against an in-memory SQLite database, and for `go`, `hono`
 * and `aspnet` it tests the documented body limit.
 *
 *   node tests/templates/run.mjs <fastapi|functions|hono|aspnet|go>
 *
 * It copies the code blocks out of the Markdown, installs the newest framework versions, and
 * starts a small app that uses them. Every stack gets the same requests and must write the same
 * log lines, so a framework release that breaks a template fails here (Hono 5 did, silently).
 *
 * Writes only to tests/templates/.build/ (git-ignored). Needs the network, and uv, node, go or
 * the .NET 10 SDK for the stack being run.
 */

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const references = path.join(here, '..', '..', 'references');
const stack = process.argv[2];
const build = path.join(here, '.build', stack ?? '');

/** The one fenced block in `file` that contains `marker`. */
function block(file, marker) {
  const text = readFileSync(path.join(references, file), 'utf8').replace(/\r\n/g, '\n');
  const found = [...text.matchAll(/^ *```\w+\n([\s\S]*?)^ *```/gm)].map((m) => m[1]).filter((b) => b.includes(marker));
  assert.equal(found.length, 1, `${file}: ${found.length} code blocks contain ${JSON.stringify(marker)}`);
  return found[0];
}

/** Python functions as the methods of a class. */
const methods = (...parts) => parts.join('\n').replace(/^(?=.)/gm, '    ');

/** The part of `text` from `start` up to `end`; both must be there. */
function between(text, start, end) {
  const from = text.indexOf(start);
  const to = end ? text.indexOf(end, from) : text.length;
  assert.ok(from >= 0 && to > from, `not found: ${start} … ${end}`);
  return text.slice(from, to);
}

function write(rel, text) {
  const file = path.join(build, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function run(command, { show = false } = {}) {
  const env = { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false', PYTHONIOENCODING: 'utf-8' };
  const r = spawnSync(command, { cwd: build, env, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const output = `${r.stdout}${r.stderr}`;
  if (r.status !== 0) {
    console.error(output);
    throw new Error(`exit ${r.status}: ${command}`);
  }
  if (show) console.log(output.trim());
  return output;
}

// ---------------------------------------------------------------------------
// Each stack: put the documented code in place, then return the app's output
// ---------------------------------------------------------------------------

const stacks = {
  fastapi() {
    const doc = 'backend-fastapi.md';
    const setup = 'backend-fastapi-setup.md';
    const logging = 'backend-fastapi-logging.md';
    const errors = block('security-errors-logging.md', 'def error_envelope');
    write('app/core/logging.py', block(logging, 'def configure_logging') + '\n' + block('security-errors-logging.md', 'class ScrubFilter'));
    write('app/core/http/envelope.py', between(errors, '# app/core/http/envelope.py', '# app/core/http/error_response.py'));
    write('app/core/http/error_response.py', between(errors, '# app/core/http/error_response.py', '# app/core/http/error_mapper.py'));
    write('error_mapper.txt', between(errors, '# app/core/http/error_mapper.py'));
    write('app/core/http/middleware/security_headers.py', between(block(setup, 'class SecurityHeadersMiddleware'), '# app/core/http/middleware/security_headers.py')
      .replace('class SecurityHeadersMiddleware', "SECURITY_HEADERS = {'X-Content-Type-Options': 'nosniff'}\n\nclass SecurityHeadersMiddleware"));
    write('app/core/http/middleware/request_context.py', block(logging, 'class RequestContextMiddleware'));
    write('app/core/http/middleware/body_limit.py', between(block(setup, 'class BodyLimitMiddleware'), '# app/core/http/middleware/body_limit.py'));
    const scrub = between(block(logging, 'def test_password_is_scrubbed'), '@pytest.fixture\ndef restore_root_logger', '# Application Insights export');
    write('test_documented.py', `import logging\nimport pytest\nfrom app.core.logging import configure_logging\n\n${scrub}`);
    const reads = block(doc, 'async def get_owned');
    const writes = block(doc, 'class OrderUpdate');
    const passwords = block('security-passwords-sessions.md', 'def verify_login');
    write('documented_writes.py', [
      'from writes_setup import *',
      between(writes, 'class OrderUpdate', '# unsafe'),
      between(writes, 'class OrderPatch', '# service.py'),
      `class OrderRepository(Repository):\n${methods(between(reads, 'async def get_owned', '# manager.py'), between(writes, 'async def update_owned'))}`,
      `class OrderService(OrderServiceBase):\n${methods(between(writes, 'async def update(', '# repository.py'))}`,
      between(passwords, 'import asyncio', '# service.py'),
      `class UserRepository(UserRepositoryBase):\n${methods(between(passwords, 'async def replace_password_hash'))}`,
      `class LoginService(LoginServiceBase):\n${methods(between(passwords, 'async def login', '# repository.py'))}`,
    ].join('\n\n'));
    // --isolated: otherwise uv settles for whatever FastAPI the system Python already has
    const uv = 'uv run --isolated --no-project --upgrade --with fastapi --with python-multipart --with "sqlalchemy[asyncio]" --with aiosqlite --with argon2-cffi --with httpx --with python-json-logger --with pytest python';
    run(`${uv} -m pytest -q -p no:cacheprovider`, { show: true });
    return run(`${uv} app_under_test.py`);
  },

  functions() {
    write('app/core/logging.py', block('backend-fastapi-logging.md', 'def configure_logging') + '\n' + block('security-errors-logging.md', 'class ScrubFilter'));
    write('app/core/http/envelope.py', between(block('security-errors-logging.md', 'def error_envelope'), '# app/core/http/envelope.py', '# app/core/http/error_response.py'));
    write('app/core/http/decorators.py', block('backend-function-apps.md', 'def with_request_context'));
    return run('uv run --isolated --no-project --upgrade --with azure-functions --with pydantic --with python-json-logger python app_under_test.py');
  },

  hono() {
    const doc = 'backend-hono-setup.md';
    write('app/core/logging.ts', block(doc, 'AsyncLocalStorage'));
    write('app/core/http/middleware/request-context.middleware.ts', between(block(doc, 'export const requestContext'), '// app/core/http', '// app/gateway.ts'));
    write('app/core/errors.ts', `import { AppError } from './app-error';\n\n${block(doc, 'class PayloadTooLarge')}`);
    write('app/core/http/middleware/body-limits.middleware.ts', block(doc, 'export const bodyLimits'));
    run('npm install --ignore-scripts --no-audit --no-fund hono@latest @hono/node-server@latest pino@latest drizzle-orm@latest tsx@latest typescript@latest @types/node@latest');
    run('npx tsc --noEmit');
    run('npx tsx --test logging.test.ts body-limits.test.ts', { show: true });
    return run('npx tsx app-under-test.ts');
  },

  aspnet() {
    const doc = 'backend-aspnet-setup.md';
    write('RequestContextMiddleware.cs', block(doc, 'class RequestContextMiddleware'));
    write('Log.cs', block(doc, 'void RequestCompleted'));
    write('BodyLimitMiddleware.cs', block(doc, 'class BodyLimitMiddleware'));
    run('dotnet run -- body-limit', { show: true });
    return run('dotnet run --no-build');
  },

  go() {
    const doc = 'backend-go-setup.md';
    const imports = (...names) => `import (\n${names.map((n) => `\t"${n}"\n`).join('')})\n\n`;
    write('internal/core/logging/logging.go', block(doc, 'func New(cfg config.Config').replace('type ctxKey', `${imports('context', 'io', 'log/slog', 'strings', 'time', 'demo/internal/core/config')}type ctxKey`));
    write('internal/core/http/middleware/request_context.go', `package middleware\n\n${imports('log/slog', 'regexp', 'time', 'github.com/gin-gonic/gin', 'github.com/google/uuid', 'demo/internal/core/logging')}${block(doc, 'func RequestContext(')}`);
    write('internal/core/errors.go', `package core\n\n${imports('net/http')}${block(doc, 'type PayloadTooLarge struct')}`);
    write('internal/core/http/middleware/body_limit.go', `package middleware\n\n${imports('errors', 'io', 'net/http', 'strings', 'github.com/gin-gonic/gin', 'demo/internal/core')}${block(doc, 'func BodyLimit(')}`);
    run('go mod init demo');
    run('go get github.com/gin-gonic/gin@latest github.com/google/uuid@latest');
    run('go mod tidy');
    run('go vet ./...');
    run('go test ./...', { show: true });
    return run('go run .');
  },
};

// ---------------------------------------------------------------------------
// The same expectations for every stack
// ---------------------------------------------------------------------------

const ORDER = '/api/v1/orders/{}';
const EXPECTED = {
  'case-ok': { status: 200, level: 'info', route: ORDER },
  'case-anonymous': { status: 401, level: 'warn', route: ORDER, reason: /^unauthenticated$/ },
  'case-missing': { status: 404, level: 'warn', route: ORDER, reason: /^order_not_found$/ },
  'case-invalid': { status: 422, level: 'warn', route: ORDER, reason: /qty/ },
  'case-crash': { status: 500, level: 'error', route: ORDER, reason: /^internal_error$/ },
  'case-unmatched': { status: 404, level: 'warn', route: 'unmatched', reason: /not.found/i },
  'case-health': { status: 200, probe: true },
  'case-ready': { status: 200, probe: true },
  'case-unready': { status: 503, level: 'error', route: '/ready', reason: /^not_ready$/ },   // a failing probe is logged
};
// The Functions host answers an unknown path itself, before any of our code runs.
const NOT_OURS = { functions: ['case-unmatched'] };
const LEVELS = { info: 'info', information: 'info', warn: 'warn', warning: 'warn', error: 'error' };

/** One log line as { event, level, status, route, reason, request_id }, from any of the four formats. */
function logLine(o) {
  const fields = o.State ?? o; // ASP.NET Core's JSON console nests the fields and keeps scopes apart
  return {
    event: o.event ?? String(o.State?.['{OriginalFormat}'] ?? '').split(' ')[0],
    level: LEVELS[String(o.level ?? o.LogLevel).toLowerCase()],
    status: Number(fields.status),
    route: String(fields.route).replace(/:\w+|\{\w+\}/g, '{}'),
    reason: fields.reason ?? undefined,
    request_id: o.request_id ?? (o.Scopes ?? []).find((s) => s.request_id)?.request_id,
  };
}

function check(output) {
  const lines = output.split(/\r?\n/).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  const replies = lines.filter((l) => l.reply);
  const logs = lines.filter((l) => !l.reply).map(logLine).filter((l) => l.event === 'http.request.completed');
  const cases = Object.entries(EXPECTED).filter(([name]) => !NOT_OURS[stack]?.includes(name));
  let failed = 0;
  for (const [name, want] of cases) {
    try {
      const reply = replies.find((r) => r.reply === name);
      assert.ok(reply, 'no reply');
      assert.equal(reply.status, want.status, 'reply status');
      assert.equal(reply.request_id, name, 'X-Request-ID on the reply');
      const own = logs.filter((l) => l.request_id === name);
      assert.equal(own.length, want.probe ? 0 : 1, 'number of http.request.completed lines');
      if (!want.probe) {
        const { level, status, route, reason } = own[0];
        assert.deepEqual({ level, status, route }, { level: want.level, status: want.status, route: want.route });
        if (want.reason) assert.match(String(reason), want.reason, 'reason');
        else assert.equal(reason, undefined, 'reason');
        assert.doesNotMatch(String(reason), /submitted-value/, 'reason must not repeat what the caller sent');
      }
      console.log(`ok   ${name}`);
    } catch (e) {
      failed += 1;
      console.error(`FAIL ${name}: ${e.message}`);
    }
  }
  if (failed) {
    console.error(`\nThe app's output:\n${output}`);
    throw new Error(`${stack}: ${failed} of ${cases.length} cases failed`);
  }
}

if (!Object.hasOwn(stacks, stack ?? '')) {
  console.error(`usage: node tests/templates/run.mjs <${Object.keys(stacks).join('|')}>`);
  process.exit(2);
}
rmSync(build, { recursive: true, force: true });
cpSync(path.join(here, stack), build, { recursive: true });
try {
  check(stacks[stack]());
  console.log(`${stack}: the documented request-log code works on the newest versions`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
