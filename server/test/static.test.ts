import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeApp } from './helpers.js';

test('web UI: hashed assets are immutable, page routes fall back, missing files 404', async (ctx) => {
  const web = await mkdtemp(join(tmpdir(), 'aether-web-'));
  await mkdir(join(web, 'assets'));
  await writeFile(join(web, 'index.html'), '<!doctype html><div id="root"></div>');
  await writeFile(join(web, 'manifest.webmanifest'), '{"name":"Aether"}');
  await writeFile(join(web, 'sw.js'), '// sw');
  await writeFile(join(web, 'assets', 'index-abc.js'), 'export {}');
  const t = await makeApp({}, undefined, web);
  ctx.after(async () => {
    await t.close();
    await rm(web, { recursive: true, force: true });
  });

  let res = await t.app.inject({ url: '/assets/index-abc.js' });
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-type']), /javascript/);
  assert.match(String(res.headers['cache-control']), /immutable/);

  for (const url of ['/manifest.webmanifest', '/sw.js']) {
    res = await t.app.inject({ url });
    assert.equal(res.statusCode, 200, url);
    assert.equal(res.headers['cache-control'], 'no-cache', url);
  }

  res = await t.app.inject({ url: '/tv/95396?season=2' });
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-type']), /text\/html/);
  assert.equal(res.headers['cache-control'], 'no-cache');

  for (const url of ['/assets/index-old.js', '/favicon-missing.png', '/missing.webmanifest']) {
    res = await t.app.inject({ url });
    assert.equal(res.statusCode, 404, url);
    assert.equal(res.json().error.code, 'NOT_FOUND');
  }
});
