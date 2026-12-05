import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clapperboard,
  CloudDownload,
  ExternalLink,
  Library,
  LoaderCircle,
  Puzzle,
  RefreshCw,
} from 'lucide-react';
import type { ConnectionTest, ServiceName, Settings, SettingsPatch } from '@aether/shared';
import { ConnectionChecks } from '../components/ConnectionChecks';
import { redactUrl } from '../lib/format';
import { Field } from '../components/Field';
import { FullText } from '../components/FullText';
import { LogoMark } from '../components/Logo';
import { OrbitArt } from '../components/Orbit';
import { Switch } from '../components/Switch';
import { ApiRequestError, pluginsQuery, send, settingsQuery } from '../lib/api';
import { toast } from '../lib/toast';

const STEPS = ['welcome', 'tmdb', 'gopeed', 'silo', 'providers', 'done'] as const;
type Step = (typeof STEPS)[number];
const LABELS: Record<Step, string> = {
  welcome: 'Welcome',
  tmdb: 'Discovery',
  gopeed: 'Downloads',
  silo: 'Library',
  providers: 'Providers',
  done: 'Ready',
};

/** What happened at each service step, for the summary. */
type Outcome = 'ok' | 'warn' | 'skipped';

export const Route = createFileRoute('/welcome')({
  validateSearch: (s: Record<string, unknown>): { step: Step } => ({
    step: STEPS.includes(s.step as Step) ? (s.step as Step) : 'welcome',
  }),
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(settingsQuery),
  component: Welcome,
});

const errorText = (err: unknown) => (err instanceof ApiRequestError ? err.message : 'Could not reach the Aether server');

function Welcome() {
  const { step } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: saved } = useQuery(settingsQuery);
  const [outcomes, setOutcomes] = useState<Partial<Record<ServiceName, Outcome>>>({});
  const index = STEPS.indexOf(step);
  const go = (s: Step) => void navigate({ search: { step: s }, resetScroll: true });
  const next = () => go(STEPS[Math.min(STEPS.length - 1, index + 1)] as Step);
  const back = () => go(STEPS[Math.max(0, index - 1)] as Step);
  const record = (service: ServiceName, o: Outcome) => setOutcomes((m) => ({ ...m, [service]: o }));

  if (!saved) return null;

  return (
    <div className="relative min-h-dvh overflow-hidden">
      <title>Set up Aether</title>
      <OrbitArt className="pointer-events-none opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent_70%)]" />
      <div className="relative mx-auto flex min-h-dvh max-w-[640px] flex-col px-4 pt-8 pb-10 sm:pt-14">
        <header className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2.5">
            <LogoMark />
            <span className="text-base font-semibold tracking-tight">Aether</span>
          </span>
          {step !== 'done' && <SkipSetup />}
        </header>

        {step !== 'welcome' && <Progress index={index} />}

        <main className="mt-8 flex flex-1 flex-col">
          {step === 'welcome' && <Intro onStart={next} />}
          {step === 'tmdb' && <TmdbStep saved={saved} onBack={back} onDone={(o) => (record('tmdb', o), next())} />}
          {step === 'gopeed' && <GopeedStep saved={saved} onBack={back} onDone={(o) => (record('gopeed', o), next())} />}
          {step === 'silo' && <SiloStep saved={saved} onBack={back} onDone={(o) => (record('silo', o), next())} />}
          {step === 'providers' && <ProvidersStep onBack={back} onDone={next} />}
          {step === 'done' && <Done saved={saved} outcomes={outcomes} onBack={back} />}
        </main>
      </div>
    </div>
  );
}

function Progress({ index }: { index: number }) {
  const steps = STEPS.slice(1);
  return (
    <nav aria-label="Setup progress" className="mt-8">
      <ol className="flex gap-1.5">
        {steps.map((s, i) => {
          const state = i + 1 < index ? 'done' : i + 1 === index ? 'current' : 'todo';
          return (
            <li key={s} className="flex flex-1 flex-col gap-2" aria-current={state === 'current' ? 'step' : undefined}>
              <span className={`h-1 rounded-full transition-colors ${state === 'todo' ? 'bg-white/10' : 'bg-accent'}`} />
              <span className={`hidden font-mono text-[11px] sm:block ${state === 'current' ? 'text-ink' : 'text-muted'}`}>
                {LABELS[s]}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function SkipSetup() {
  const complete = useCompleteSetup();
  return (
    <button
      type="button"
      onClick={() => complete.mutate('/settings')}
      className="text-[13px] text-muted hover:text-ink"
      title="Go straight to Settings; you can come back here from there"
    >
      Skip setup
    </button>
  );
}

function useCompleteSetup() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (_to: '/' | '/settings') => send<Settings>('PUT', '/settings', { setupComplete: true }),
    onSuccess: (s, to) => {
      qc.setQueryData(['settings'], s);
      void navigate({ to });
    },
    onError: (err) => toast({ tone: 'error', title: 'Could not finish setup', detail: errorText(err) }),
  });
}

/* ---------- Steps ---------- */

function Intro({ onStart }: { onStart: () => void }) {
  const parts = [
    { icon: Clapperboard, title: 'Discovery', body: 'TMDB for posters, search and episode lists.' },
    { icon: CloudDownload, title: 'Downloads', body: 'Gopeed fetches the stream you pick.' },
    { icon: Library, title: 'Library', body: 'Silo files it and shows what you already have.' },
  ];
  return (
    <section className="flex flex-1 flex-col justify-center gap-8 pb-10">
      <div className="flex flex-col gap-4">
        <span className="font-mono text-xs tracking-[0.08em] text-accent uppercase">First-time setup</span>
        <h1 className="text-4xl leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-5xl">
          Find it. Pick it. It lands in Silo.
        </h1>
        <p className="text-[15px] leading-relaxed text-dim">
          Let’s connect the three services Aether works with. It takes about two minutes, every step is tested as you
          go, and you can change anything later in Settings.
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {parts.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex flex-col gap-2 rounded-2xl bg-surface/80 p-4 backdrop-blur hairline">
            <Icon size={18} className="text-accent-soft" aria-hidden="true" />
            <span className="font-medium">{title}</span>
            <span className="text-[13px] leading-snug text-muted">{body}</span>
          </li>
        ))}
      </ul>
      <div>
        <PrimaryButton onClick={onStart} autoFocus>
          Get started <ArrowRight size={16} aria-hidden="true" />
        </PrimaryButton>
      </div>
    </section>
  );
}

interface StepProps {
  saved: Settings;
  onBack: () => void;
  onDone: (outcome: Outcome) => void;
}

/** Local draft for a step, seeded from saved settings. Only changed fields are sent. */
function useDraft<K extends keyof Settings>(saved: Settings, keys: readonly K[]) {
  const [draft, setDraft] = useState(() => Object.fromEntries(keys.map((k) => [k, saved[k]])) as Pick<Settings, K>);
  const set = <F extends K>(k: F, v: Settings[F]) => setDraft((d) => ({ ...d, [k]: v }));
  const changes = (): SettingsPatch =>
    Object.fromEntries(keys.filter((k) => JSON.stringify(draft[k]) !== JSON.stringify(saved[k])).map((k) => [k, draft[k]]));
  return { draft, set, changes };
}

/** Save the step's changes, then run the service's connection test. */
function useSaveAndTest(service: ServiceName) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: SettingsPatch) => {
      if (Object.keys(patch).length) qc.setQueryData(['settings'], await send<Settings>('PUT', '/settings', patch));
      // Anything cached from the old URL or key is now wrong.
      void qc.invalidateQueries({ predicate: (q) => ['tmdb', 'silo', 'transfers'].includes(String(q.queryKey[0])) });
      return send<ConnectionTest>('POST', `/settings/test/${service}`);
    },
  });
}

function StepShell(props: {
  icon: typeof Clapperboard;
  eyebrow: string;
  title: string;
  intro: React.ReactNode;
  children: React.ReactNode;
  test?: ReturnType<typeof useSaveAndTest>;
  onBack: () => void;
  onContinue: () => void;
  onSkip?: () => void;
  continueLabel?: string;
  continueDisabled?: boolean;
}) {
  const { test } = props;
  const failed = !!test?.data && !test.data.ok;
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <span className="flex items-center gap-2 font-mono text-xs tracking-[0.08em] text-accent uppercase">
          <props.icon size={14} aria-hidden="true" /> {props.eyebrow}
        </span>
        <h1 className="text-3xl font-semibold tracking-[-0.02em]">{props.title}</h1>
        <div className="text-[15px] leading-relaxed text-dim">{props.intro}</div>
      </div>
      <form
        className="flex flex-col gap-5 rounded-2xl bg-surface/90 p-5 backdrop-blur hairline sm:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          props.onContinue();
        }}
      >
        {props.children}
        {test?.data && <ConnectionChecks result={test.data} />}
        {test?.error && <p className="text-[13px] text-amber">{errorText(test.error)}</p>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="button" onClick={props.onBack} className="flex h-11 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium text-dim hover:text-ink">
            <ArrowLeft size={15} aria-hidden="true" /> Back
          </button>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {props.onSkip && (
              <button type="button" onClick={props.onSkip} className="h-11 rounded-[10px] px-3 text-[13px] font-medium text-dim hover:text-ink">
                {failed ? 'Continue anyway' : 'Skip for now'}
              </button>
            )}
            <PrimaryButton type="submit" disabled={test?.isPending || props.continueDisabled}>
              {test?.isPending && <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />}
              {props.continueLabel ?? (failed ? 'Test again' : 'Test and continue')}
            </PrimaryButton>
          </div>
        </div>
      </form>
    </section>
  );
}

function TmdbStep({ saved, onBack, onDone }: StepProps) {
  const { draft, set, changes } = useDraft(saved, ['tmdbApiKey'] as const);
  const test = useSaveAndTest('tmdb');
  const run = async () => {
    const r = await test.mutateAsync(changes()).catch(() => null);
    if (r?.ok) onDone('ok');
  };
  return (
    <StepShell
      icon={Clapperboard}
      eyebrow="Step 1 · Discovery"
      title="Connect TMDB"
      intro={<>Posters, search and episode lists come from The Movie Database. A free account gives you an API key in a minute.</>}
      test={test}
      onBack={onBack}
      onContinue={() => void run()}
      onSkip={() => onDone(test.data?.ok === false ? 'warn' : 'skipped')}
      continueDisabled={!draft.tmdbApiKey}
    >
      <Field
        label="API key or read access token"
        secret
        autoFocus
        value={draft.tmdbApiKey}
        onChange={(v) => set('tmdbApiKey', v)}
        placeholder="Paste the v3 API key or the v4 read access token"
        hint={
          <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-soft hover:text-white">
            Get a free key at themoviedb.org <ExternalLink size={11} aria-hidden="true" />
          </a>
        }
      />
    </StepShell>
  );
}

function GopeedStep({ saved, onBack, onDone }: StepProps) {
  const { draft, set, changes } = useDraft(saved, ['gopeedUrl', 'gopeedToken'] as const);
  const test = useSaveAndTest('gopeed');
  const run = async () => {
    const r = await test.mutateAsync(changes()).catch(() => null);
    if (r?.ok) onDone('ok');
  };
  return (
    <StepShell
      icon={CloudDownload}
      eyebrow="Step 2 · Downloads"
      title="Connect Gopeed"
      intro={
        <>
          Gopeed downloads the streams you send. With the bundled docker-compose it is already running at{' '}
          <code className="font-mono text-[13px] text-silver">http://gopeed:9999</code> and needs no token, so
          testing it is usually all there is to do.
        </>
      }
      test={test}
      onBack={onBack}
      onContinue={() => void run()}
      onSkip={() => onDone(test.data?.ok === false ? 'warn' : 'skipped')}
      continueDisabled={!draft.gopeedUrl}
    >
      <Field label="Gopeed URL" autoFocus={!draft.gopeedUrl} value={draft.gopeedUrl} onChange={(v) => set('gopeedUrl', v)} placeholder="http://gopeed:9999" />
      <Field
        label="API token (optional)"
        secret
        value={draft.gopeedToken}
        onChange={(v) => set('gopeedToken', v)}
        placeholder="Only if you set one in Gopeed"
        hint="Needed only when Gopeed has an API token configured (Gopeed → Settings → API)."
      />
    </StepShell>
  );
}

function SiloStep({ saved, onBack, onDone }: StepProps) {
  const { draft, set, changes } = useDraft(saved, [
    'siloUrl',
    'siloJellyfinUrl',
    'siloApiKey',
    'moviesRoot',
    'seriesRoot',
    'tagTmdbFolders',
  ] as const);
  const [advanced, setAdvanced] = useState(!!saved.siloJellyfinUrl && !saved.siloJellyfinUrl.includes(':8096'));
  const test = useSaveAndTest('silo');
  const run = async () => {
    const r = await test.mutateAsync(changes()).catch(() => null);
    if (r?.ok) onDone('ok');
  };
  const tag = draft.tagTmdbFolders ? ' {tmdb-95396}' : '';
  const siloAdmin = siloBrowserUrl(draft.siloUrl, '/admin/api-keys');
  return (
    <StepShell
      icon={Library}
      eyebrow="Step 3 · Library"
      title="Connect Silo"
      intro={
        <>
          Silo is your library. Aether files downloads where Silo expects them, shows what you already have, and asks Silo
          to rescan when a download finishes.
        </>
      }
      test={test}
      onBack={onBack}
      onContinue={() => void run()}
      onSkip={() => onDone(test.data?.ok === false ? 'warn' : 'skipped')}
      continueDisabled={!draft.siloUrl}
    >
      <Field
        label="Silo URL"
        autoFocus={!draft.siloUrl}
        value={draft.siloUrl}
        onChange={(v) => set('siloUrl', v)}
        placeholder="http://192.168.1.10:8090"
        hint="Your Silo server as Aether reaches it: its address on your network, or http://silo:8080 if Aether shares a Docker network with Silo."
      />
      <Field
        label="Admin API key"
        secret
        value={draft.siloApiKey}
        onChange={(v) => set('siloApiKey', v)}
        placeholder="sa_…"
        hint={
          <>
            In Silo, finish its first-run setup, then open Admin → API keys and create a key.{' '}
            {siloAdmin && (
              <a href={siloAdmin} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-soft hover:text-white">
                Open Silo’s API keys <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </>
        }
      />
      {advanced ? (
        <Field
          label="Jellyfin API URL"
          value={draft.siloJellyfinUrl}
          onChange={(v) => set('siloJellyfinUrl', v)}
          placeholder="Empty: the Silo host on port 8096"
          hint="Silo’s Jellyfin-compatible API, used for the In Silo badges."
        />
      ) : (
        <button type="button" onClick={() => setAdvanced(true)} className="self-start text-[13px] text-muted hover:text-ink">
          Jellyfin API on a different address?
        </button>
      )}

      <div className="flex flex-col gap-4 border-t border-hairline pt-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Movies folder" value={draft.moviesRoot} onChange={(v) => set('moviesRoot', v)} placeholder="/mnt/media/movies" />
          <Field label="Series folder" value={draft.seriesRoot} onChange={(v) => set('seriesRoot', v)} placeholder="/mnt/media/series" />
        </div>
        <p className="-mt-2 text-xs text-muted">
          Paths inside Silo’s container, under its MEDIA_CONTAINER_ROOT. Gopeed mounts the media at the same path, and Silo
          needs a library for each folder.
        </p>
        <label className="flex items-center justify-between gap-4">
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px] font-medium">Tag folders with the TMDB id</span>
            <span className="text-xs text-muted">Helps Silo match titles that share a name.</span>
          </span>
          <Switch label="Tag folders with the TMDB id" checked={draft.tagTmdbFolders} onChange={(v) => set('tagTmdbFolders', v)} />
        </label>
        <code className="rounded-[10px] bg-sunken px-3 py-2 font-mono text-xs text-silver hairline [overflow-wrap:anywhere]" title="Example episode path">
          {draft.seriesRoot.replace(/\/+$/, '')}/Severance (2022){tag}/Season 01/
          <span className="text-ink">Severance - S01E01.mkv</span>
        </code>
      </div>
    </StepShell>
  );
}

function ProvidersStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ ...pluginsQuery, refetchInterval: (q) => (q.state.data?.syncing ? 1500 : false) });
  const sync = useMutation({
    mutationFn: () => send('POST', '/plugins/refresh'),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['plugins'] }),
    onError: (err) => toast({ tone: 'error', title: 'Sync failed', detail: errorText(err) }),
  });
  const syncing = sync.isPending || !!data?.syncing;
  const ready = data?.providers.filter((p) => p.ready).length ?? 0;
  const enabled = data?.providers.filter((p) => p.ready && p.enabled).length ?? 0;

  // A fresh install syncs the default repository in the background; start one if nothing ever ran.
  useEffect(() => {
    if (data && !data.syncing && data.providers.length === 0 && data.repos.some((r) => !r.fetchedAt) && sync.isIdle) sync.mutate();
  }, [data, sync]);

  return (
    <StepShell
      icon={Puzzle}
      eyebrow="Step 4 · Providers"
      title="Stream providers"
      intro={
        <>
          Providers find streams for a title. Aether starts with the community Nuvio repository. In Settings you can add
          more Nuvio repositories or Stremio addons (Torrentio, for one), and switch providers off.
        </>
      }
      onBack={onBack}
      onContinue={onDone}
      continueLabel="Continue"
    >
      <div className="flex flex-col gap-3">
        {(data?.repos ?? []).map((r) => (
          <div key={r.url} className="flex items-center gap-3 rounded-xl bg-sunken px-4 py-3 hairline">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium">{r.name || 'Provider repository'}</span>
              <FullText
                text={r.error ?? redactUrl(r.url)}
                cut={r.error ? 'end' : 'middle'}
                label={r.error ? 'error' : 'address'}
                className={`font-mono text-[11px] ${r.error ? 'text-amber' : 'text-muted'}`}
              />
            </div>
            <span className={`shrink-0 font-mono text-xs ${r.error ? 'text-amber' : 'text-silver'}`}>
              {r.error ? 'error' : r.kind === 'stremio' ? 'Stremio addon' : `${r.providerCount} providers`}
            </span>
          </div>
        ))}
        {data && data.repos.length === 0 && <p className="text-[13px] text-muted">No sources yet. Add a Nuvio repository or a Stremio addon in Settings → Providers.</p>}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-[13px] text-dim" aria-live="polite">
          {syncing ? (
            <>
              <LoaderCircle size={14} className="animate-spin text-accent" aria-hidden="true" /> Downloading providers…
            </>
          ) : (
            <>
              <Check size={14} className={ready ? 'text-mint' : 'text-muted'} strokeWidth={3} aria-hidden="true" />
              {enabled} of {ready} providers ready
            </>
          )}
        </span>
        <button
          type="button"
          disabled={syncing}
          onClick={() => sync.mutate()}
          className="flex h-9 items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-medium hairline hover:bg-white/6 disabled:opacity-50"
        >
          <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} aria-hidden="true" /> Sync
        </button>
      </div>
    </StepShell>
  );
}

function Done({
  saved,
  outcomes,
  onBack,
}: {
  saved: Settings;
  outcomes: Partial<Record<ServiceName, Outcome>>;
  onBack: () => void;
}) {
  const complete = useCompleteSetup();
  const rows: { service: ServiceName; label: string; configured: boolean; missing: string }[] = [
    { service: 'tmdb', label: 'TMDB', configured: !!saved.tmdbApiKey, missing: 'Discover and search stay empty until a key is added.' },
    { service: 'gopeed', label: 'Gopeed', configured: !!saved.gopeedUrl, missing: 'Streams can be browsed but not downloaded yet.' },
    { service: 'silo', label: 'Silo', configured: !!(saved.siloUrl && saved.siloApiKey), missing: 'No In Silo badges or automatic rescans yet.' },
  ];
  // Test results live in memory; after a reload, fall back to what is saved.
  const outcomeOf = (r: (typeof rows)[number]): 'ok' | 'warn' | 'saved' | undefined => {
    const o = outcomes[r.service];
    if (o === 'ok' || o === 'warn') return o;
    return r.configured ? 'saved' : undefined;
  };
  const allOk = rows.every((r) => outcomeOf(r) === 'ok');
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <span className="font-mono text-xs tracking-[0.08em] text-accent uppercase">All set</span>
        <h1 className="text-3xl font-semibold tracking-[-0.02em]">{allOk ? 'Everything is connected' : 'Ready to go'}</h1>
        <p className="text-[15px] leading-relaxed text-dim">
          {allOk ? 'Search for something, pick an episode and press Send best.' : 'You can finish the rest any time in Settings.'}
        </p>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-2xl bg-surface/90 backdrop-blur hairline">
        {rows.map((r) => {
          const o = outcomeOf(r);
          return (
            <li key={r.service} className="flex items-start gap-3 border-b border-hairline px-5 py-4 last:border-b-0">
              <span
                className={`mt-1.5 size-2 shrink-0 rounded-full ${o === 'ok' ? 'bg-mint' : o === 'warn' ? 'bg-amber' : o === 'saved' ? 'bg-silver' : 'bg-white/20'}`}
                aria-hidden="true"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">
                  {r.label}{' '}
                  <span className="text-[13px] font-normal text-muted">
                    · {o === 'ok' ? 'connected' : o === 'warn' ? 'saved, test failed' : o === 'saved' ? 'saved' : 'not set up'}
                  </span>
                </span>
                {o !== 'ok' && o !== 'saved' && <span className="text-[13px] text-muted">{r.missing}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col gap-2 rounded-2xl p-1 text-[13px] text-muted">
        <span className="font-medium text-dim">Shortcuts</span>
        <span>
          <Kbd>/</Kbd> search · <Kbd>j</Kbd>
          <Kbd>k</Kbd> move · <Kbd>⇧</Kbd>
          <Kbd>↵</Kbd> send best · <Kbd>t</Kbd> transfers
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="flex h-11 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium text-dim hover:text-ink">
          <ArrowLeft size={15} aria-hidden="true" /> Back
        </button>
        <PrimaryButton className="ml-auto" autoFocus disabled={complete.isPending} onClick={() => complete.mutate('/')}>
          {complete.isPending && <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />}
          Start exploring <ArrowRight size={16} aria-hidden="true" />
        </PrimaryButton>
      </div>
    </section>
  );
}

/* ---------- Bits ---------- */

/**
 * Silo's address as the browser sees it. On a shared Docker network Aether may reach Silo as
 * `http://silo:8080`, which the browser cannot open, so Silo's default published port (8090) on this
 * host is the best guess.
 */
function siloBrowserUrl(siloUrl: string, path: string): string | null {
  try {
    const u = new URL(siloUrl);
    const internal = !u.hostname.includes('.') && u.hostname !== 'localhost';
    const base = internal ? `${location.protocol}//${location.hostname}:8090` : u.origin;
    return `${base}${path}`;
  } catch {
    return null;
  }
}

function PrimaryButton({ className = '', children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={`flex h-11 items-center justify-center gap-2 rounded-[10px] bg-ink px-5 font-semibold text-canvas transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="mx-0.5 rounded border border-white/12 px-1.5 font-mono text-[11px] text-dim">{children}</kbd>;
}
