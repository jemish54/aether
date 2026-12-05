import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_MANIFEST_URL } from '@aether/shared';
import { normalizeManifestUrl } from '../src/config/store.js';
import { fakeUpstream, makeApp } from './helpers.js';

const TOKEN = 'gp_secret_token_1234abcd';

test('env vars seed defaults and secrets come back masked', async () => {
  const t = await makeApp({ GOPEED_URL: 'http://gopeed:9999/', GOPEED_TOKEN: TOKEN, TMDB_API_KEY: '' });
  const res = await t.app.inject({ method: 'GET', url: '/api/settings' });
  assert.equal(res.statusCode, 200);
  const s = res.json();
  assert.equal(s.gopeedUrl, 'http://gopeed:9999', 'trailing slash trimmed');
  assert.equal(s.gopeedToken, '••••••••abcd');
  assert.ok(!res.body.includes(TOKEN), 'raw secret never in a response');
  assert.equal(s.tmdbApiKey, '');
  assert.deepEqual(s.manifestUrls, [DEFAULT_MANIFEST_URL]);
  assert.equal(s.providerTimeoutMs, 12_000);
  assert.equal(s.moviesRoot, '/mnt/media/movies');
  await t.close();
});

test('PUT keeps a masked secret, replaces a new one, and survives a restart', async () => {
  const t = await makeApp({ GOPEED_TOKEN: TOKEN });
  const masked = (await t.app.inject({ method: 'GET', url: '/api/settings' })).json().gopeedToken;

  let res = await t.app.inject({
    method: 'PUT',
    url: '/api/settings',
    payload: { gopeedToken: masked, seriesRoot: '/data/tv/', tagTmdbFolders: true },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(t.ctx.config.settings.gopeedToken, TOKEN, 'masked value kept the stored secret');
  assert.equal(res.json().seriesRoot, '/data/tv');

  res = await t.app.inject({ method: 'PUT', url: '/api/settings', payload: { siloApiKey: 'sa_new_admin_key_9999' } });
  assert.equal(res.statusCode, 200);

  const file = join(t.dataDir, 'config.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600, 'config.json is private');
  assert.ok((await readFile(file, 'utf8')).includes('sa_new_admin_key_9999'));
  await t.app.close();

  const again = await makeApp({}, t.dataDir);
  const s = again.ctx.config.settings;
  assert.equal(s.siloApiKey, 'sa_new_admin_key_9999');
  assert.equal(s.gopeedToken, TOKEN, 'file wins over (now empty) env');
  assert.equal(s.tagTmdbFolders, true);
  await again.close();
});

test('PUT rejects invalid values with a 400 envelope', async () => {
  const t = await makeApp();
  for (const payload of [{ gopeedUrl: 'ftp://nope' }, { providerTimeoutMs: 10 }, { moviesRoot: 'relative' }, { bogus: 1 }]) {
    const res = await t.app.inject({ method: 'PUT', url: '/api/settings', payload });
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    assert.equal(res.json().error.code, 'BAD_REQUEST');
  }
  await t.close();
});

test('manifest URLs follow the Nuvio normalization rule', () => {
  assert.equal(normalizeManifestUrl('https://x.dev/repo/'), 'https://x.dev/repo/manifest.json');
  assert.equal(normalizeManifestUrl('https://x.dev/m.json'), 'https://x.dev/m.json');
  assert.equal(normalizeManifestUrl('https://x.dev/repo?ref=main'), 'https://x.dev/repo/manifest.json?ref=main');
});

test('Gopeed connection test reports token problems without leaking it', async () => {
  const gopeed = await fakeUpstream((f) => {
    f.get('/api/v1/tasks', async (req, reply) => {
      if (req.headers['x-api-token'] !== TOKEN) return reply.status(401).send({ code: 401, msg: 'unauthorized' });
      return { code: 0, msg: '', data: [{ id: 'a' }] };
    });
  });
  const t = await makeApp({ GOPEED_URL: gopeed.url, GOPEED_TOKEN: 'wrong-token-value-0000' });

  let res = await t.app.inject({ method: 'POST', url: '/api/settings/test/gopeed' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().ok, false);
  assert.match(res.json().checks[0].detail, /rejected/);
  assert.ok(!res.body.includes('wrong-token-value'));

  await t.ctx.config.updateSettings({ gopeedToken: TOKEN });
  res = await t.app.inject({ method: 'POST', url: '/api/settings/test/gopeed' });
  assert.equal(res.json().ok, true);
  assert.match(res.json().checks[0].detail, /1 running/);

  res = await t.app.inject({ method: 'POST', url: '/api/settings/test/plex' });
  assert.equal(res.statusCode, 400);
  await t.close();
  await gopeed.close();
});

test('Silo connection test checks the Jellyfin API, library and scan API', async () => {
  const silo = await fakeUpstream((f) => {
    f.get('/System/Info/Public', async () => ({ ServerName: 'silo', Version: '1.0.0' }));
    f.get('/Items', async (req, reply) =>
      req.headers['x-emby-token'] === 'sa_key_123456789' ? { TotalRecordCount: 42 } : reply.status(401).send({}),
    );
    f.get('/api/v2/scan/capabilities', async (req, reply) =>
      req.headers.authorization === 'Bearer sa_key_123456789' ? { modes: ['library'] } : reply.status(403).send({}),
    );
  });
  // One fake serves both APIs, so point the Jellyfin URL at it explicitly.
  const t = await makeApp({ SILO_URL: silo.url, SILO_JELLYFIN_URL: silo.url, SILO_API_KEY: 'sa_key_123456789' });
  const res = await t.app.inject({ method: 'POST', url: '/api/settings/test/silo' });
  const body = res.json();
  assert.equal(body.ok, true, JSON.stringify(body));
  assert.deepEqual(
    body.checks.map((c: { name: string }) => c.name),
    ['Jellyfin API', 'Library read', 'Scan API'],
  );
  assert.match(body.checks[1].detail, /42/);
  await t.close();
  await silo.close();
});
