import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeApp } from './helpers.js';

test('a fresh install needs setup, and finishing it survives a restart', async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), 'aether-setup-'));
  ctx.after(() => rm(dir, { recursive: true, force: true }));

  // No env vars at all: the server starts and asks for onboarding.
  let t = await makeApp({}, dir);
  let s = (await t.app.inject({ url: '/api/settings' })).json();
  assert.equal(s.setupComplete, false);
  assert.equal(s.tmdbApiKey, '');

  const res = await t.app.inject({ method: 'PUT', url: '/api/settings', payload: { setupComplete: true } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().setupComplete, true);
  await t.close();

  t = await makeApp({}, dir);
  s = (await t.app.inject({ url: '/api/settings' })).json();
  assert.equal(s.setupComplete, true);
  await t.close();
});

test('a config written before onboarding existed counts as set up', async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), 'aether-setup-'));
  ctx.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'config.json'), JSON.stringify({ version: 1, settings: { gopeedUrl: 'http://gopeed:9999' }, providers: {} }));

  const t = await makeApp({}, dir);
  ctx.after(() => t.close());
  const s = (await t.app.inject({ url: '/api/settings' })).json();
  assert.equal(s.setupComplete, true);
  assert.equal(s.gopeedUrl, 'http://gopeed:9999');
});
