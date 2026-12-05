import type { ConnectionTest, ServiceName, Settings } from '@aether/shared';
import { UpstreamError, requestJson } from '../lib/http.js';
import {
  TMDB_API,
  gopeedHeaders,
  siloJellyfinBase,
  siloJellyfinHeaders,
  siloNativeHeaders,
  tmdbAuth,
  withQuery,
} from './upstreams.js';

type Check = ConnectionTest['checks'][number];

const TIMEOUT = 6_000;

function failure(name: string, err: unknown, hints: Record<number, string> = {}): Check {
  if (err instanceof UpstreamError && err.status !== null && hints[err.status]) {
    return { name, ok: false, detail: hints[err.status] as string };
  }
  return { name, ok: false, detail: err instanceof Error ? err.message : String(err) };
}

async function testTmdb(s: Settings, tmdbBase = TMDB_API): Promise<Check[]> {
  if (!s.tmdbApiKey) return [{ name: 'API key', ok: false, detail: 'TMDB API key is not set' }];
  const auth = tmdbAuth(s.tmdbApiKey);
  try {
    await requestJson('TMDB', withQuery(`${tmdbBase}/configuration`, auth.query), {
      headers: auth.headers,
      timeoutMs: TIMEOUT,
    });
    return [{ name: 'API key', ok: true, detail: 'TMDB accepted the key' }];
  } catch (err) {
    return [failure('API key', err, { 401: 'TMDB rejected the key' })];
  }
}

interface GopeedEnvelope {
  code: number;
  msg: string;
  data: unknown[] | null;
}

async function testGopeed(s: Settings): Promise<Check[]> {
  if (!s.gopeedUrl) return [{ name: 'Gopeed API', ok: false, detail: 'Gopeed URL is not set' }];
  try {
    const { data } = await requestJson<GopeedEnvelope>('Gopeed', `${s.gopeedUrl}/api/v1/tasks?status=running`, {
      headers: gopeedHeaders(s),
      timeoutMs: TIMEOUT,
    });
    if (data?.code !== 0) return [{ name: 'Gopeed API', ok: false, detail: `Gopeed error: ${data?.msg || 'unknown'}` }];
    const running = Array.isArray(data.data) ? data.data.length : 0;
    return [{ name: 'Gopeed API', ok: true, detail: `Connected · ${running} running` }];
  } catch (err) {
    return [
      failure('Gopeed API', err, {
        401: s.gopeedToken ? 'Gopeed rejected the API token' : 'Gopeed requires an API token',
        403: 'Gopeed rejected the API token',
      }),
    ];
  }
}

interface SiloPublicInfo {
  ServerName?: string;
  Version?: string;
}

async function testSilo(s: Settings): Promise<Check[]> {
  if (!s.siloUrl) return [{ name: 'Silo', ok: false, detail: 'Silo URL is not set' }];
  const jf = siloJellyfinBase(s);
  const checks: Check[] = [];

  try {
    const { data } = await requestJson<SiloPublicInfo>('Silo', `${jf}/System/Info/Public`, { timeoutMs: TIMEOUT });
    checks.push({
      name: 'Jellyfin API',
      ok: true,
      detail: [data?.ServerName, data?.Version].filter(Boolean).join(' · ') || 'Reachable',
    });
  } catch (err) {
    checks.push(failure('Jellyfin API', err));
  }

  if (!s.siloApiKey) {
    checks.push({ name: 'API key', ok: false, detail: 'Silo admin API key (sa_…) is not set' });
    return checks;
  }

  try {
    const { data } = await requestJson<{ TotalRecordCount?: number }>(
      'Silo',
      withQuery(`${jf}/Items`, { Recursive: true, Limit: 1, IncludeItemTypes: 'Movie,Series' }),
      { headers: siloJellyfinHeaders(s), timeoutMs: TIMEOUT },
    );
    checks.push({ name: 'Library read', ok: true, detail: `${data?.TotalRecordCount ?? 0} movies and series indexed` });
  } catch (err) {
    checks.push(failure('Library read', err, { 401: 'Silo rejected the API key' }));
  }

  try {
    await requestJson('Silo', `${s.siloUrl}/api/v2/scan/capabilities`, {
      headers: siloNativeHeaders(s),
      timeoutMs: TIMEOUT,
    });
    checks.push({ name: 'Scan API', ok: true, detail: 'Targeted folder scans available' });
  } catch (err) {
    checks.push(
      failure('Scan API', err, {
        401: 'Scans need an admin API key (sa_…)',
        403: 'Scans need an admin API key (sa_…)',
        404: 'Scan API not registered: run Silo in integrated or api mode',
      }),
    );
  }
  return checks;
}

const runners: Record<ServiceName, (s: Settings) => Promise<Check[]>> = {
  tmdb: testTmdb,
  gopeed: testGopeed,
  silo: testSilo,
};

export async function testConnection(
  service: ServiceName,
  settings: Settings,
  opts: { tmdbBase?: string } = {},
): Promise<ConnectionTest> {
  const started = performance.now();
  const checks = service === 'tmdb' ? await testTmdb(settings, opts.tmdbBase) : await runners[service](settings);
  return {
    service,
    ok: checks.every((c) => c.ok),
    latencyMs: Math.round(performance.now() - started),
    checks,
  };
}
