// A failed query is logged without the row it failed on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import pino from 'pino';
import { rootLogger } from './app/core/logging';

function logged(err: Error): string {
  let line = '';
  const serializers = (rootLogger as unknown as Record<symbol, pino.LoggerOptions['serializers']>)[pino.symbols.serializersSym as symbol];
  pino({ serializers }, { write: (s: string) => { line += s; } }).error({ err }, 'error.unhandled');
  return line;
}
const driver = Object.assign(new Error('Key (email)=(ana@example.com) already exists.'), { code: '23505' });
const failed = () => new DrizzleQueryError('insert into users (email) values ($1)', ['ana@example.com'], driver);

test('the parameters stay out; the type, code and stack stay in', () => {
  const line = logged(failed());
  assert.doesNotMatch(line, /ana@example/);
  assert.match(line, /"type":"DrizzleQueryError","code":"23505","stack":"[^"]*logging\.test\.ts/);
});

test('an error that wraps the failed query is treated the same', () => {
  const cause = failed();
  assert.doesNotMatch(logged(new Error(`signup failed: ${cause.message}`, { cause })), /ana@example/);
});

test('any other error keeps its message', () => {
  assert.match(logged(new Error('disk full')), /disk full/);
});
