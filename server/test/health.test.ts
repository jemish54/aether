import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './helpers.js';

test('GET /api/health reports status and version', async () => {
  const t = await makeApp();
  const res = await t.app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.version, 'test');
  assert.equal(typeof body.providers.total, 'number');
  await t.close();
});

test('unknown API routes return the error envelope', async () => {
  const t = await makeApp();
  const res = await t.app.inject({ method: 'GET', url: '/api/nope' });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.code, 'NOT_FOUND');
  await t.close();
});
