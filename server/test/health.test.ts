import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import type { Env } from '../src/env.js';

const env: Env = {
  host: '127.0.0.1',
  port: 0,
  dataDir: '/tmp/aether-test',
  webDir: null,
  logLevel: 'silent',
  version: 'test',
};

test('GET /api/health reports status and version', async () => {
  const app = await buildApp(env, { logger: false });
  const res = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.version, 'test');
  assert.deepEqual(body.providers, { total: 0, enabled: 0 });
  await app.close();
});

test('unknown API routes return the error envelope', async () => {
  const app = await buildApp(env, { logger: false });
  const res = await app.inject({ method: 'GET', url: '/api/nope' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.code, 'NOT_FOUND');
  await app.close();
});
