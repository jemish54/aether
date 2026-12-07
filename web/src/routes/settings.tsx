import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { LoaderCircle, MonitorDown, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { ConnectionTest, PluginsState, RefreshResult, ServiceName, Settings, SettingsPatch } from '@aether/shared';
import { MASK_CHAR } from '@aether/shared';
import { Chip } from '../components/Chip';
import { FullText } from '../components/FullText';
import { ConnectionChecks } from '../components/ConnectionChecks';
import { Switch } from '../components/Switch';
import { ApiRequestError, pluginsQuery, send, settingsQuery } from '../lib/api';
import { redactUrl } from '../lib/format';
import { promptInstall, usePwaState } from '../lib/pwa';
import { toast } from '../lib/toast';

export const Route = createFileRoute('/settings')({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(settingsQuery),
  component: SettingsPage,
});

const errorText = (err: unknown) => (err instanceof ApiRequestError ? err.message : 'Could not reach the Aether server');
const input =
  'h-10 w-full min-w-0 rounded-[10px] bg-sunken px-3 text-base text-ink hairline outline-none placeholder:text-muted/70 focus:border-accent/60 sm:text-sm';

function SettingsPage() {
  const qc = useQueryClient();
  const { data: saved } = useQuery(settingsQuery);
  const [draft, setDraft] = useState<SettingsPatch>({});
  const dirty = Object.keys(draft).length > 0;

  const save = useMutation({
    mutationFn: (patch: SettingsPatch) => send<Settings>('PUT', '/settings', patch),
    onSuccess: (next) => {
      qc.setQueryData(['settings'], next);
      setDraft({});
      // New keys or URLs change what every upstream query returns.
      void qc.invalidateQueries({ predicate: (q) => ['tmdb', 'silo', 'transfers', 'plugins'].includes(String(q.queryKey[0])) });
    },
  });

  if (!saved) return null;
  const value = <K extends keyof Settings>(k: K): Settings[K] => (k in draft ? (draft[k] as Settings[K]) : saved[k]);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) =>
    setDraft((d) => {
      const next = { ...d, [k]: v };
      if (JSON.stringify(v) === JSON.stringify(saved[k])) delete next[k];
      return next;
    });

  const saveNow = async () => {
    if (!dirty) return true;
    try {
      await save.mutateAsync(draft);
      toast({ tone: 'ok', title: 'Settings saved' });
      return true;
    } catch (err) {
      toast({ tone: 'error', title: 'Settings not saved', detail: errorText(err) });
      return false;
    }
  };

  const field = { value, set };

  return (
    <main className="mx-auto flex max-w-[960px] flex-col gap-10 px-4 pt-6 pb-32 sm:px-10 sm:pt-8">
      <title>Settings · Aether</title>
      <header className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-dim">
          Saved to the data volume.{' '}
          <Link to="/welcome" search={{ step: 'tmdb' }} className="font-medium text-accent-soft hover:text-white">
            Run guided setup again →
          </Link>
        </p>
      </header>

      <Section id="connections" title="Connections" hint="Each Test saves pending changes first.">
        <ServiceCard service="tmdb" title="TMDB" hint="Posters, search and episode lists. A v3 API key or a v4 read access token." beforeTest={saveNow}>
          <Secret label="API key or read token" k="tmdbApiKey" {...field} />
        </ServiceCard>
        <ServiceCard service="gopeed" title="Gopeed" hint="Downloads. The token is Gopeed's API token (Settings → API in Gopeed)." beforeTest={saveNow}>
          <Text label="URL" k="gopeedUrl" placeholder="http://gopeed:9999" {...field} />
          <Secret label="API token" k="gopeedToken" {...field} />
        </ServiceCard>
        <ServiceCard service="silo" title="Silo" hint="In Silo badges read the Jellyfin-compatible API; scans use the native API." beforeTest={saveNow}>
          <Text label="Native API URL" k="siloUrl" placeholder="http://192.168.1.10:8090" {...field} />
          <Text label="Jellyfin API URL" k="siloJellyfinUrl" placeholder="Empty: the native host on port 8096" {...field} />
          <Secret label="Admin API key" k="siloApiKey" {...field} />
        </ServiceCard>
      </Section>

      <Section id="library" title="Library layout" hint="Paths as Gopeed and Silo see them inside their containers.">
        <div className="grid grid-cols-1 gap-4 rounded-2xl bg-surface p-5 hairline sm:grid-cols-2">
          <Text label="Movies root" k="moviesRoot" placeholder="/mnt/media/movies" {...field} />
          <Text label="Series root" k="seriesRoot" placeholder="/mnt/media/series" {...field} />
          <label className="flex items-center justify-between gap-4 sm:col-span-2">
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">Tag folders with the TMDB id</span>
              <span className="text-[13px] text-muted">Adds {'{tmdb-603}'} to title folders so Silo matches the exact title.</span>
            </span>
            <Switch label="Tag folders with the TMDB id" checked={value('tagTmdbFolders')} onChange={(v) => set('tagTmdbFolders', v)} />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[13px] text-dim">Provider timeout (seconds)</span>
            <input
              type="number"
              min={2}
              max={120}
              className={input}
              value={Math.round(value('providerTimeoutMs') / 1000)}
              onChange={(e) => set('providerTimeoutMs', Math.min(120, Math.max(2, Number(e.target.value) || 12)) * 1000)}
            />
          </label>
          <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <span className="text-[13px] text-dim">Example paths</span>
            <code className="rounded-[10px] bg-sunken px-3 py-2 font-mono text-xs text-silver hairline [overflow-wrap:anywhere]">
              {examplePath(value('moviesRoot'), 'The Matrix (1999)', 603, value('tagTmdbFolders'), 'The Matrix (1999).mkv')}
            </code>
            <code className="rounded-[10px] bg-sunken px-3 py-2 font-mono text-xs text-silver hairline [overflow-wrap:anywhere]">
              {examplePath(value('seriesRoot'), 'Severance (2022)', 95396, value('tagTmdbFolders'), 'Season 01/Severance - S01E01.mkv')}
            </code>
          </div>
        </div>
      </Section>

      <Providers />

      <WebAppSection />

      {dirty && (
        <div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-[640px] animate-fade-in items-center gap-3 rounded-2xl bg-raised p-3 pl-5 shadow-2xl shadow-black/60 hairline">
          <span className="flex-1 text-[13px] text-dim">
            {Object.keys(draft).length} unsaved {Object.keys(draft).length === 1 ? 'change' : 'changes'}
          </span>
          <button type="button" onClick={() => setDraft({})} className="h-10 rounded-[10px] px-4 text-[13px] font-medium text-dim hover:text-ink">
            Discard
          </button>
          <button
            type="button"
            disabled={save.isPending}
            onClick={() => void saveNow()}
            className="flex h-10 items-center gap-2 rounded-[10px] bg-ink px-5 font-semibold text-canvas hover:bg-white disabled:opacity-50"
          >
            {save.isPending && <LoaderCircle size={15} className="animate-spin" />}
            Save
          </button>
        </div>
      )}
    </main>
  );
}

function examplePath(root: string, folder: string, id: number, tag: boolean, rest: string) {
  return `${root.replace(/\/+$/, '')}/${folder}${tag ? ` {tmdb-${id}}` : ''}/${rest}`;
}

function Section({ id, title, hint, children, action }: { id: string; title: string; hint?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-36 flex-col gap-4 sm:scroll-mt-24" aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight">{title}</h2>
          {hint && <p className="text-[13px] text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

type FieldProps<K extends keyof Settings> = {
  label: string;
  k: K;
  placeholder?: string;
  value: <T extends keyof Settings>(k: T) => Settings[T];
  set: <T extends keyof Settings>(k: T, v: Settings[T]) => void;
};

function Text({ label, k, placeholder, value, set }: FieldProps<'gopeedUrl' | 'siloUrl' | 'siloJellyfinUrl' | 'moviesRoot' | 'seriesRoot'>) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[13px] text-dim">{label}</span>
      <input className={`${input} font-mono sm:text-[13px]`} value={value(k)} placeholder={placeholder} spellCheck={false} autoComplete="off" onChange={(e) => set(k, e.target.value.trim())} />
    </label>
  );
}

/** Secrets arrive masked. Focusing selects the mask so typing replaces it; an untouched mask is never sent. */
function Secret({ label, k, value, set }: FieldProps<'tmdbApiKey' | 'gopeedToken' | 'siloApiKey'>) {
  const v = value(k);
  const masked = v.startsWith(MASK_CHAR);
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="flex items-center gap-2 text-[13px] text-dim">
        {label}
        {v && masked && <Chip variant="muted">saved</Chip>}
      </span>
      <input
        className={`${input} font-mono sm:text-[13px]`}
        type={masked ? 'text' : 'password'}
        value={v}
        placeholder="Not set"
        spellCheck={false}
        autoComplete="off"
        onFocus={(e) => masked && e.target.select()}
        onChange={(e) => set(k, e.target.value.trim())}
      />
    </label>
  );
}

function ServiceCard({ service, title, hint, children, beforeTest }: {
  service: ServiceName;
  title: string;
  hint: string;
  children: React.ReactNode;
  beforeTest: () => Promise<boolean>;
}) {
  const test = useMutation({ mutationFn: () => send<ConnectionTest>('POST', `/settings/test/${service}`) });
  return (
    <div className="flex flex-col gap-4 rounded-2xl bg-surface p-5 hairline">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <h3 className="font-semibold">{title}</h3>
          <p className="text-[13px] text-muted">{hint}</p>
        </div>
        <button
          type="button"
          disabled={test.isPending}
          onClick={async () => {
            if (await beforeTest()) test.mutate();
          }}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-medium hairline hover:bg-white/6 disabled:opacity-50"
        >
          {test.isPending && <LoaderCircle size={14} className="animate-spin" />}
          Test
        </button>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
      {test.data && <ConnectionChecks result={test.data} />}
      {test.error && <p className="text-[13px] text-amber">{errorText(test.error)}</p>}
    </div>
  );
}

function Providers() {
  const qc = useQueryClient();
  const { data, error } = useQuery(pluginsQuery);
  const [repoUrl, setRepoUrl] = useState('');
  const [filter, setFilter] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  // An unanswered remove goes away by itself (blur is unreliable on phones).
  useEffect(() => {
    if (!removing) return;
    const id = setTimeout(() => setRemoving(null), 6_000);
    return () => clearTimeout(id);
  }, [removing]);
  const setState = (s: PluginsState) => qc.setQueryData(['plugins'], s);

  const sync = useMutation({
    mutationFn: () => send<RefreshResult>('POST', '/plugins/refresh'),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['plugins'] });
      void qc.invalidateQueries({ queryKey: ['health'] });
      toast({
        tone: r.providers.failed.length ? 'info' : 'ok',
        title: `${r.providers.ready} providers ready`,
        detail: [`${r.repos.filter((x) => x.ok).length}/${r.repos.length} repos`, r.providers.failed.length ? `${r.providers.failed.length} failed` : null, `${(r.durationMs / 1000).toFixed(1)}s`]
          .filter(Boolean)
          .join(' · '),
      });
    },
    onError: (err) => toast({ tone: 'error', title: 'Sync failed', detail: errorText(err) }),
  });
  const addRepo = useMutation({
    mutationFn: (url: string) => send<PluginsState>('POST', '/plugins/repos', { url }),
    onSuccess: (s) => {
      setState(s);
      setRepoUrl('');
      void qc.invalidateQueries({ queryKey: ['settings'] });
      const added = s.repos.at(-1);
      if (added?.kind === 'nuvio' && !added.error) {
        toast({
          tone: 'ok',
          title: `${added.name || 'Repository'} added, switched off`,
          detail: `Turn on all ${added.providerCount} providers with its switch, or pick some below.`,
        });
      }
    },
    onError: (err) => toast({ tone: 'error', title: 'Source not added', detail: errorText(err) }),
  });
  const removeRepo = useMutation({
    mutationFn: (url: string) => send<PluginsState>('DELETE', `/plugins/repos?url=${encodeURIComponent(url)}`),
    onSuccess: (s) => {
      setState(s);
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (err) => toast({ tone: 'error', title: 'Source not removed', detail: errorText(err) }),
  });
  const toggleRepo = useMutation({
    mutationFn: ({ url, enabled }: { url: string; enabled: boolean }) => send<PluginsState>('PATCH', '/plugins/repos', { url, enabled }),
    onSuccess: setState,
    onError: (err) => toast({ tone: 'error', title: 'Source not updated', detail: errorText(err) }),
  });
  const toggle = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) => send<PluginsState>('PATCH', `/plugins/${encodeURIComponent(key)}`, { enabled }),
    onSuccess: setState,
    onError: (err) => toast({ tone: 'error', title: 'Provider not updated', detail: errorText(err) }),
  });

  const providers = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (data?.providers ?? []).filter((p) => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
  }, [data, filter]);
  const enabled = data?.providers.filter((p) => p.enabled && p.ready).length ?? 0;
  const syncing = sync.isPending || !!data?.syncing;

  return (
    <Section
      id="providers"
      title="Providers"
      hint={
        data
          ? `${enabled} of ${data.providers.length} enabled · Sources are Nuvio repositories (scrapers run in a sandbox) and Stremio addons. The same stream found twice is shown once.`
          : undefined
      }
      action={
        <button
          type="button"
          disabled={syncing}
          onClick={() => sync.mutate()}
          className="flex h-9 items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-medium hairline hover:bg-white/6 disabled:opacity-50"
        >
          <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} /> Sync providers
        </button>
      }
    >
      {error && <p className="text-[13px] text-amber">{errorText(error)}</p>}
      <div className="flex flex-col overflow-hidden rounded-2xl bg-surface hairline">
        {(data?.repos ?? []).map((r) => (
          <div key={r.url} className="flex items-center gap-3 border-b border-hairline px-5 py-3.5">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-2 font-medium">
                <span className="truncate">{r.name || 'Source'}</span>
                {r.version && <span className="shrink-0 font-mono text-[11px] text-muted">v{r.version}</span>}
                {r.kind && <Chip variant="outline">{r.kind === 'stremio' ? 'Stremio addon' : 'Nuvio'}</Chip>}
                {r.error ? <Chip variant="amber">error</Chip> : r.kind === 'nuvio' && <Chip variant="muted">{r.providerCount} providers</Chip>}
              </span>
              {/* Addon URLs can hold API keys (debrid, say): the path is shown redacted. */}
              <FullText
                text={r.error ?? redactUrl(r.url)}
                cut={r.error ? 'end' : 'middle'}
                label={r.error ? 'error' : 'address'}
                className={`font-mono text-[11px] ${r.error ? 'text-amber' : 'text-muted'}`}
              />
            </div>
            {(() => {
              const own = (data?.providers ?? []).filter((p) => p.repoUrl === r.url);
              if (own.length === 0) return null;
              const on = own.filter((p) => p.enabled).length;
              return (
                <span className="flex shrink-0 items-center gap-2">
                  {r.kind === 'nuvio' && <span className="hidden font-mono text-[11px] text-muted sm:inline">{on}/{own.length} on</span>}
                  <Switch
                    label={`${on > 0 ? 'Turn off' : 'Turn on'} every provider in ${r.name || 'this source'}`}
                    checked={on > 0}
                    disabled={toggleRepo.isPending && toggleRepo.variables?.url === r.url}
                    onChange={(v) => toggleRepo.mutate({ url: r.url, enabled: v })}
                  />
                </span>
              );
            })()}
            {removing === r.url ? (
              <span className="flex shrink-0 items-center gap-1">
                <button type="button" autoFocus onClick={() => removeRepo.mutate(r.url)} className="h-8 rounded-lg bg-amber/15 px-2.5 text-xs font-medium text-amber">
                  Remove
                </button>
                <button type="button" aria-label="Keep it" title="Keep it" onClick={() => setRemoving(null)} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink">
                  <X size={15} />
                </button>
              </span>
            ) : (
              <button type="button" aria-label={`Remove ${r.name || r.url}`} onClick={() => setRemoving(r.url)} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink">
                <Trash2 size={15} />
              </button>
            )}
          </div>
        ))}
        <form
          className="flex gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (repoUrl.trim()) addRepo.mutate(repoUrl.trim());
          }}
        >
          <input className={`${input} font-mono sm:text-[13px]`} value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} placeholder="Nuvio repo or Stremio addon …/manifest.json" aria-label="Nuvio repository or Stremio addon manifest URL" spellCheck={false} />
          <button type="submit" disabled={!repoUrl.trim() || addRepo.isPending} className="flex h-10 shrink-0 items-center gap-1.5 rounded-[10px] bg-ink px-4 font-semibold text-canvas hover:bg-white disabled:opacity-40">
            {addRepo.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Plus size={15} />} Add
          </button>
        </form>
      </div>

      {data && data.providers.length > 0 && (
        <div className="flex flex-col overflow-hidden rounded-2xl bg-surface hairline">
          <div className="border-b border-hairline p-3">
            <input className={input} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Filter ${data.providers.length} providers`} aria-label="Filter providers" />
          </div>
          <ul className="max-h-[560px] overflow-y-auto">
            {providers.map((p) => (
              <li key={p.key} className="flex min-h-14 items-center gap-3 border-b border-hairline px-5 py-2.5 last:border-b-0">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={`truncate font-medium ${p.enabled ? '' : 'text-muted'}`}>{p.name}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted">v{p.version}</span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {p.kind === 'stremio' && <Chip variant="outline">Stremio</Chip>}
                    {[...new Set(p.supportedTypes.map((t) => (t === 'tv' ? 'series' : t)))].map((t) => (
                      <Chip key={t} variant="muted">{t}</Chip>
                    ))}
                    {p.formats.slice(0, 3).map((f) => (
                      <Chip key={f}>{f}</Chip>
                    ))}
                    {!p.ready && <Chip variant="amber" title={p.error}>{p.error ? 'broken' : 'not synced'}</Chip>}
                    {p.duplicateOf && (
                      <Chip variant="muted" title={duplicateNote(p.duplicateOf, data)}>
                        duplicate
                      </Chip>
                    )}
                  </span>
                </div>
                <Switch
                  label={`${p.enabled ? 'Disable' : 'Enable'} ${p.name}`}
                  checked={p.enabled}
                  disabled={toggle.isPending && toggle.variables?.key === p.key}
                  onChange={(v) => toggle.mutate({ key: p.key, enabled: v })}
                />
              </li>
            ))}
            {providers.length === 0 && <li className="px-5 py-8 text-center text-[13px] text-muted">No provider matches “{filter}”.</li>}
          </ul>
        </div>
      )}
    </Section>
  );
}


function WebAppSection() {
  const { installed, canInstall, secureContext, isIos } = usePwaState();

  const statusText = installed
    ? 'Running as an installed web app.'
    : canInstall
      ? 'Install Aether as a standalone app on your device.'
      : isIos
        ? 'In Safari, open the Share menu and choose Add to Home Screen.'
        : !secureContext
          ? 'PWA install prompts and service worker caching require HTTPS (or localhost). Serve Aether behind a TLS reverse proxy to enable them.'
          : 'Use your browser menu to install or add Aether to your home screen.';

  return (
    <Section id="pwa" title="Web app" hint="Install Aether on desktop or mobile as a standalone PWA.">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-surface p-5 hairline">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="font-medium">Progressive Web App</span>
            {installed ? (
              <Chip variant="mint">installed</Chip>
            ) : canInstall ? (
              <Chip variant="accent">ready</Chip>
            ) : !secureContext ? (
              <Chip variant="amber">HTTPS required</Chip>
            ) : null}
          </div>
          <p className="text-[13px] text-muted">{statusText}</p>
        </div>
        {canInstall && (
          <button
            type="button"
            onClick={() => void promptInstall()}
            className="flex h-10 shrink-0 items-center gap-2 rounded-[10px] bg-ink px-4 font-semibold text-canvas hover:bg-white"
          >
            <MonitorDown size={15} aria-hidden="true" />
            Install app
          </button>
        )}
      </div>
    </Section>
  );
}

/** Which copy of a scraper runs instead of this one. */
function duplicateNote(key: string, data: PluginsState): string {
  const p = data.providers.find((x) => x.key === key);
  const repo = p && data.repos.find((r) => r.url === p.repoUrl);
  return p
    ? `Backup copy: the one from ${repo?.name || 'another repository'} (v${p.version}) runs first, and this one runs only when it finds nothing.`
    : 'Backup copy: another copy runs first.';
}
