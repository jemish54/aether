import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowDownToLine, Check, KeyRound, Layers, LoaderCircle, RotateCw, Users, X } from 'lucide-react';
import type { DownloadMedia, DownloadPreview, Stream } from '@aether/shared';
import { compareByBest, compareByQuality, isSendable, matchesProviders, normalizeProviders, pickBest, rankStreams } from '@aether/shared';
import { batchDefaultsQuery, movieDefaultsQuery, send } from '../lib/api';
import { downloadBody, sendToGopeed } from '../lib/downloads';
import { useStreams, type StreamRun } from '../lib/streams';
import { Chip } from './Chip';
import { FullText } from './FullText';
import { ProviderPicker } from './ProviderPicker';

type Filter = 'all' | 'rules' | '4K' | '1080p' | '720p' | 'http' | 'hls' | 'torrent';
type Sort = 'best' | 'quality' | 'size';

const FILTERS: { id: Filter; label: string; test: (s: Stream) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: '4K', label: '4K', test: (s) => s.resolution === '4K' },
  { id: '1080p', label: '1080p', test: (s) => s.resolution === '1080p' },
  { id: '720p', label: '720p', test: (s) => s.resolution === '720p' },
  { id: 'http', label: 'Direct HTTP', test: (s) => s.protocol === 'http' },
  { id: 'hls', label: 'HLS', test: (s) => s.protocol === 'hls' },
  { id: 'torrent', label: 'Torrents', test: (s) => s.protocol === 'torrent' },
];
const SORTS: Record<Sort, { label: string; compare: (a: Stream, b: Stream) => number }> = {
  best: { label: 'Best match', compare: compareByBest },
  quality: { label: 'Quality', compare: compareByQuality },
  size: { label: 'Size', compare: (a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0) },
};
const PROTOCOL_LABEL = { http: 'Direct', hls: 'HLS', torrent: 'Torrent', dash: 'DASH' } as const;

export function StreamPanel({
  media,
  heading,
  selectedProviders = [],
  onChangeProviders,
}: {
  media: DownloadMedia | null;
  heading: string;
  /** Providers pinned for this series (empty: search all enabled providers). */
  selectedProviders?: string[];
  onChangeProviders?: (providers: string[]) => void;
}) {
  const qc = useQueryClient();
  const [nonce, setNonce] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pinned = useMemo(() => normalizeProviders(selectedProviders), [selectedProviders]);
  const target = media
    ? { type: media.type, tmdbId: media.tmdbId, season: media.season, episode: media.episode, providers: pinned }
    : { type: 'tv' as const, tmdbId: 0 };
  const run = useStreams(target, nonce);
  const visibleStreams = useMemo(
    () => (pinned.length > 0 ? run.streams.filter((s) => matchesProviders(s, pinned)) : run.streams),
    [run.streams, pinned],
  );
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('best');
  const [focused, setFocused] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, 'sending' | 'sent'>>({});
  // Rows whose release name is unfolded in full (click "more", or `o` on the focused row).
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const setUnfoldedRow = (id: string, open: boolean) =>
    setUnfolded((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  const list = useRef<HTMLDivElement>(null);
  const mediaKey = media ? `${media.type}:${media.tmdbId}:${media.season}:${media.episode}` : '';

  // A new episode starts clean.
  useEffect(() => {
    setFocused(null);
    setSent({});
    setUnfolded(new Set());
  }, [mediaKey]);

  const best = useMemo(() => pickBest(visibleStreams), [visibleStreams]);
  // "My rules": what a one-click download would accept, from the same saved rules (films have their own).
  const rules = useQuery(media?.type === 'movie' ? movieDefaultsQuery : batchDefaultsQuery);
  const effectiveRules = useMemo(
    () => (rules.data ? (pinned.length > 0 ? { ...rules.data, providers: pinned } : rules.data) : null),
    [rules.data, pinned],
  );
  const fits = useMemo(() => (effectiveRules ? new Set(rankStreams(visibleStreams, effectiveRules).picks.map((s) => s.id)) : null), [effectiveRules, visibleStreams]);
  const filters = useMemo(() => (fits ? [FILTERS[0] as (typeof FILTERS)[number], { id: 'rules' as const, label: 'My rules', test: (s: Stream) => fits.has(s.id) }, ...FILTERS.slice(1)] : FILTERS), [fits]);
  const counts = useMemo(
    () => Object.fromEntries(filters.map((f) => [f.id, visibleStreams.filter(f.test).length])) as Record<Filter, number>,
    [visibleStreams, filters],
  );
  const rows = useMemo(() => {
    const test = filters.find((f) => f.id === filter)?.test ?? (() => true);
    return visibleStreams.filter(test).sort(SORTS[sort].compare);
  }, [visibleStreams, filters, filter, sort]);

  const selected = rows.find((s) => s.id === focused) ?? (best && rows.includes(best) ? best : rows.find(isSendable)) ?? null;

  const preview = useQuery({
    queryKey: ['preview', mediaKey, selected?.protocol, selected?.url],
    queryFn: () => (media && selected ? send<DownloadPreview>('POST', '/downloads/preview', downloadBody(media, selected)) : null),
    enabled: !!media && !!selected && isSendable(selected),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry: false,
  });

  async function sendStream(s: Stream | null) {
    if (!media || !s || !isSendable(s) || sent[s.id]) return;
    setSent((m) => ({ ...m, [s.id]: 'sending' }));
    const ok = await sendToGopeed(qc, media, s);
    setSent((m) => {
      const next = { ...m };
      if (ok) next[s.id] = 'sent';
      else delete next[s.id];
      return next;
    });
  }

  // j/k move, o shows the focused row's full release name, Enter sends it, Shift+Enter sends
  // best. Scoped to the panel.
  function onKeyDown(e: React.KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'j' || e.key === 'k') {
      e.preventDefault();
      const i = selected ? rows.indexOf(selected) : -1;
      const next = rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'j' ? 1 : -1)))];
      if (next) {
        setFocused(next.id);
        list.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'o' && selected) {
      e.preventDefault();
      setUnfoldedRow(selected.id, !unfolded.has(selected.id));
    } else if (e.key === 'Enter' && t.tagName !== 'BUTTON' && t.tagName !== 'A') {
      e.preventDefault();
      void sendStream(e.shiftKey ? best : selected);
    }
  }

  return (
    <section
      aria-label="Stream inspector"
      data-stream-panel
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex min-h-[360px] min-w-0 flex-[999_1_560px] scroll-mt-36 flex-col rounded-2xl bg-surface outline-none hairline sm:scroll-mt-24"
    >
      <div className="flex flex-col gap-3.5 border-b border-hairline px-4 pt-[18px] pb-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className="min-w-0 max-w-full text-lg font-semibold tracking-tight">
            <FullText text={heading} label="title" />
          </h2>
          {media && <RunStatus run={run} onRetry={() => setNonce((n) => n + 1)} />}
          {media && onChangeProviders && (
            <div className="flex items-center gap-1 sm:ml-auto">
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium hairline transition-colors ${
                  pinned.length > 0 ? 'border-accent/60 bg-accent/15 text-accent-soft' : 'text-dim hover:text-ink'
                }`}
              >
                <Layers size={12} aria-hidden="true" />
                {pinned.length > 0
                  ? `${pinned.slice(0, 2).join(', ')}${pinned.length > 2 ? ` +${pinned.length - 2}` : ''} only`
                  : 'All providers'}
              </button>
              {pinned.length > 0 && (
                <button
                  type="button"
                  aria-label="Use all providers"
                  title="Use all providers"
                  onClick={() => onChangeProviders([])}
                  className="grid size-7 place-items-center rounded-full text-muted hairline hover:text-ink"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
        {media && <Progress run={run} />}
        {visibleStreams.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {/* Phones: filters wrap and Sort gets its own line. Wider: one scrollable row. */}
            <div
              className="-mx-1 flex min-w-0 basis-full flex-wrap gap-1.5 px-1 py-0.5 sm:basis-0 sm:flex-1 sm:flex-nowrap sm:overflow-x-auto sm:[scrollbar-width:none]"
              role="group"
              aria-label="Filter streams"
            >
              {filters.filter((f) => f.id === 'all' || f.id === 'rules' || counts[f.id] > 0).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors ${
                    filter === f.id ? 'bg-accent/16 font-medium text-accent-soft ring-1 ring-accent/40' : 'text-dim hairline hover:text-ink'
                  }`}
                >
                  {f.label}
                  <span className="font-mono text-[11px] opacity-70">{counts[f.id]}</span>
                </button>
              ))}
            </div>
            <label className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-xs text-muted">
              <span>Sort</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
                className="h-9 rounded-lg bg-sunken px-2 text-base text-ink hairline sm:h-8 sm:text-xs"
                aria-label="Sort streams"
              >
                {Object.entries(SORTS).map(([id, s]) => (
                  <option key={id} value={id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>

      <div ref={list} className="flex max-h-[min(64dvh,640px)] flex-1 flex-col overflow-y-auto">
        <Body
          media={media}
          run={run}
          rows={rows}
          bestId={best?.id ?? null}
          selectedId={selected?.id ?? null}
          sent={sent}
          unfolded={unfolded}
          onUnfold={setUnfoldedRow}
          onFocus={setFocused}
          onSend={(s) => void sendStream(s)}
          onRetry={() => setNonce((n) => n + 1)}
          filtered={filter !== 'all'}
          pinned={pinned}
          onClearProviders={onChangeProviders ? () => onChangeProviders([]) : undefined}
        />
      </div>
      {pickerOpen && media && onChangeProviders && (
        <ProviderSheet
          mediaType={media.type}
          title={media.title}
          value={pinned}
          onChange={onChangeProviders}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {media && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-b-2xl border-t border-hairline bg-sunken/95 px-4 py-3.5 backdrop-blur sm:static sm:px-5">
          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-0.5">
            <span className="text-xs text-muted">{selected && selected !== best ? 'Selected stream saves to' : 'Saves to'}</span>
            {preview.data ? (
              <FullText
                text={`${preview.data.directory}/${preview.data.filename || '<torrent files>'}`}
                cut="middle"
                label="save path"
                className="font-mono text-xs text-silver"
              />
            ) : (
              <span className="font-mono text-xs text-silver">—</span>
            )}
          </div>
          <button
            type="button"
            disabled={!best || !!sent[best.id]}
            onClick={() => void sendStream(best)}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-ink px-5 font-semibold text-canvas transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
          >
            {best && sent[best.id] === 'sending' ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowDownToLine size={16} />}
            {best && sent[best.id] === 'sent' ? 'Best sent' : 'Send best to Gopeed'}
            <kbd className="hidden font-mono text-[11px] opacity-50 lg:inline">⇧↵</kbd>
          </button>
        </div>
      )}
    </section>
  );
}

function RunStatus({ run, onRetry }: { run: StreamRun; onRetry: () => void }) {
  const total = run.providers.length;
  const answered = run.providers.filter((p) => p.state === 'ok').length;
  const timedOut = run.providers.filter((p) => p.state === 'timeout').length;
  const failed = run.providers.filter((p) => p.state === 'error').length;
  const parts = total ? [`${answered} of ${total} providers answered`] : [];
  if (timedOut) parts.push(`${timedOut} timed out`);
  if (failed) parts.push(`${failed} failed`);
  return (
    <span className="flex items-center gap-2 font-mono text-xs text-muted">
      {run.status === 'running' && <LoaderCircle size={12} className="animate-spin text-accent" aria-hidden="true" />}
      <span aria-live="polite">{run.status === 'running' && !total ? 'Asking providers…' : parts.join(' · ')}</span>
      {total > 0 && <ProviderDetails run={run} />}
      {(run.status === 'done' || run.status === 'failed') && (
        <button type="button" onClick={onRetry} className="flex items-center gap-1 text-silver hover:text-white" aria-label="Search again">
          <RotateCw size={12} /> <span className="hidden sm:inline">Again</span>
        </button>
      )}
    </span>
  );
}

function ProviderDetails({ run }: { run: StreamRun }) {
  return (
    <details className="relative">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-silver hover:text-white" aria-label="Provider details">
        <Users size={12} />
      </summary>
      <div className="absolute top-6 right-0 z-30 flex max-h-72 w-72 flex-col gap-1 overflow-y-auto rounded-xl bg-raised p-2 shadow-2xl shadow-black/50 hairline sm:left-0">
        {run.providers.map((p) => (
          <div key={p.key} className="flex items-center gap-2 rounded-md px-2 py-1 text-xs" title={p.error}>
            <span
              className={`size-1.5 shrink-0 rounded-full ${
                p.state === 'ok' ? (p.count ? 'bg-mint' : 'bg-silver/50') : p.state === 'pending' ? 'animate-pulse bg-accent' : 'bg-amber'
              }`}
            />
            <span className="min-w-0 flex-1 truncate font-sans text-dim">{p.name}</span>
            <span className="text-muted">
              {p.state === 'ok' ? `${p.count}` : p.state === 'pending' ? '…' : p.state === 'timeout' ? 'timeout' : 'error'}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
}

function Progress({ run }: { run: StreamRun }) {
  const total = run.providers.length;
  const settled = run.providers.filter((p) => p.state !== 'pending').length;
  const pct = run.status === 'done' ? 100 : total ? (settled / total) * 100 : 4;
  return (
    <div className="h-0.5 overflow-hidden rounded-full bg-white/8" aria-hidden="true">
      <div
        className={`h-full rounded-full transition-[width] duration-300 ${run.status === 'done' ? 'bg-accent/40' : 'bg-accent'}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function Body(props: {
  media: DownloadMedia | null;
  run: StreamRun;
  rows: Stream[];
  bestId: string | null;
  selectedId: string | null;
  sent: Record<string, 'sending' | 'sent'>;
  unfolded: ReadonlySet<string>;
  onUnfold: (id: string, open: boolean) => void;
  onFocus: (id: string) => void;
  onSend: (s: Stream) => void;
  onRetry: () => void;
  filtered: boolean;
  pinned: readonly string[];
  onClearProviders?: () => void;
}) {
  const { media, run, rows, pinned } = props;
  if (!media) return <Empty title="Pick an episode" detail="Streams load as soon as an episode is selected." />;
  if (run.status === 'failed') return <Empty title="Search interrupted" detail={run.error} onRetry={props.onRetry} />;
  if (run.status === 'done' && run.providers.length === 0) {
    if (pinned.length > 0) {
      return (
        <Empty
          title="Pinned provider is not available"
          detail={`${pinned.join(', ')} is disabled or missing for this media type.`}
          onRetry={props.onRetry}
        >
          {props.onClearProviders && (
            <button type="button" onClick={props.onClearProviders} className="mt-1 text-sm font-medium text-accent-soft hover:text-white">
              Use all providers
            </button>
          )}
        </Empty>
      );
    }
    return (
      <Empty title="No providers enabled" detail="Add a Nuvio repository or a Stremio addon, or turn providers on in Settings.">
        <Link to="/settings" hash="providers" className="mt-1 text-sm font-medium text-accent-soft hover:text-white">
          Open provider settings →
        </Link>
      </Empty>
    );
  }
  if (rows.length === 0) {
    if (run.status === 'running') return <RowSkeletons />;
    if (!props.filtered && pinned.length > 0) {
      return (
        <Empty
          title={`No streams from ${pinned.join(', ')}`}
          detail="Try searching again, or switch back to all providers."
          onRetry={props.onRetry}
        >
          {props.onClearProviders && (
            <button type="button" onClick={props.onClearProviders} className="mt-1 text-sm font-medium text-accent-soft hover:text-white">
              Use all providers
            </button>
          )}
        </Empty>
      );
    }
    return (
      <Empty
        title={props.filtered ? 'Nothing matches this filter' : 'No streams found'}
        detail={props.filtered ? 'Try All, or another quality.' : 'Providers answered with nothing for this title. Search again later.'}
        onRetry={props.filtered ? undefined : props.onRetry}
      />
    );
  }
  return (
    <ul className="flex flex-col">
      {rows.map((s) => (
        <StreamRow
          key={s.id}
          s={s}
          best={s.id === props.bestId}
          selected={s.id === props.selectedId}
          state={props.sent[s.id]}
          unfolded={props.unfolded.has(s.id)}
          onUnfold={(open) => props.onUnfold(s.id, open)}
          onFocus={() => props.onFocus(s.id)}
          onSend={() => props.onSend(s)}
        />
      ))}
    </ul>
  );
}

function StreamRow({ s, best, selected, state, unfolded, onUnfold, onFocus, onSend }: {
  s: Stream;
  best: boolean;
  selected: boolean;
  state?: 'sending' | 'sent';
  unfolded: boolean;
  onUnfold: (open: boolean) => void;
  onFocus: () => void;
  onSend: () => void;
}) {
  const sendable = isSendable(s);
  const headerCount = Object.keys(s.headers).length;
  return (
    <li
      data-id={s.id}
      onClick={onFocus}
      className={`relative flex min-h-[76px] shrink-0 animate-fade-in cursor-default items-center gap-3 border-b border-hairline px-4 py-3 transition-colors last:border-b-0 sm:px-5 ${
        selected ? 'bg-white/[0.035] before:absolute before:inset-y-3 before:left-0 before:w-0.5 before:rounded-full before:bg-accent' : 'hover:bg-[#151823]'
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:flex-nowrap sm:overflow-hidden">
          {best && <Chip variant="accent">Best match</Chip>}
          <Chip variant={s.resolution === 'CAM' ? 'amber' : 'outline'} className={s.resolution === '4K' ? '!text-ink' : ''}>
            {s.resolution === 'Unknown' ? '—' : s.resolution}
          </Chip>
          <Chip>{PROTOCOL_LABEL[s.protocol]}</Chip>
          <Chip
            variant="muted"
            className="max-w-44 truncate"
            title={s.alsoFrom.length ? `Found by ${[s.provider, ...s.alsoFrom].join(', ')}` : undefined}
          >
            {s.provider}
            {s.alsoFrom.length > 0 && <span className="text-dim"> +{s.alsoFrom.length}</span>}
          </Chip>
          {s.linkKind === 'page' && (
            <Chip variant="amber" title="This link opens a web page, and Aether could not find the file behind it yet. Sending looks again; Best match skips it.">
              Web page
            </Chip>
          )}
          {s.pageUrl && (
            <Chip variant="muted" title={`The provider gave a web page; Aether found the file behind it.\nPage: ${s.pageUrl}`}>
              From page
            </Chip>
          )}
          {s.linkKind === 'unreachable' && (
            <Chip variant="amber" title="The file server refused this link. Best match skips it.">
              Unreachable
            </Chip>
          )}
          {s.size && <span className="shrink-0 font-mono text-[11px] text-ink">{s.size}</span>}
          {s.languages.length > 0 && (
            <span className="shrink-0 text-[11px] text-dim" title={`Audio: ${s.languages.join(', ')}`}>
              {s.languages.slice(0, 3).join(' · ')}
              {s.languages.length > 3 && ` +${s.languages.length - 3}`}
            </span>
          )}
          {s.seeders !== null && <span className="shrink-0 font-mono text-[11px] text-muted">{s.seeders} seeds</span>}
          {(s.hdr || s.codec) && <span className="hidden shrink-0 font-mono text-[11px] text-muted md:inline">{[s.hdr, s.codec].filter(Boolean).join(' · ')}</span>}
          {headerCount > 0 && (
            <span className="hidden shrink-0 items-center gap-1 font-mono text-[11px] text-muted sm:flex" title={`${Object.keys(s.headers).join(', ')} forwarded to Gopeed`}>
              <KeyRound size={11} aria-hidden="true" /> headers
            </span>
          )}
        </div>
        <FullText
          text={s.title || s.name}
          cut="middle"
          label="release name"
          open={unfolded}
          onOpenChange={(open) => {
            onFocus();
            onUnfold(open);
          }}
          className="font-mono text-xs text-muted"
        />
      </div>
      <button
        type="button"
        disabled={!sendable || !!state}
        onClick={(e) => {
          e.stopPropagation();
          onSend();
        }}
        title={sendable ? 'Send to Gopeed' : 'DASH manifests cannot be downloaded'}
        className={`flex h-9 shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed ${
          state === 'sent'
            ? 'bg-mint/12 text-mint'
            : best
              ? 'bg-ink text-canvas hover:bg-white disabled:opacity-40'
              : 'text-ink hairline hover:bg-white/6 disabled:opacity-40'
        }`}
      >
        {state === 'sending' ? <LoaderCircle size={14} className="animate-spin" /> : state === 'sent' ? <Check size={14} strokeWidth={3} /> : <ArrowDownToLine size={14} />}
        <span className="hidden sm:inline">{state === 'sent' ? 'Sent' : 'Send'}</span>
      </button>
    </li>
  );
}

function RowSkeletons() {
  return (
    <div aria-busy="true" aria-label="Loading streams">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex h-[76px] items-center gap-3 border-b border-hairline px-5 last:border-b-0">
          <div className="flex flex-1 flex-col gap-2.5">
            <div className="flex gap-1.5">
              <div className="h-5 w-14 animate-pulse rounded-md bg-raised" />
              <div className="h-5 w-12 animate-pulse rounded-md bg-raised" />
              <div className="h-5 w-20 animate-pulse rounded-md bg-raised" />
            </div>
            <div className="h-3 w-3/4 animate-pulse rounded bg-raised" />
          </div>
          <div className="h-9 w-20 animate-pulse rounded-[9px] bg-raised" />
        </div>
      ))}
    </div>
  );
}

function Empty({ title, detail, onRetry, children }: { title: string; detail?: string; onRetry?: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <p className="font-medium">{title}</p>
      {detail && <p className="max-w-sm text-[13px] text-muted">{detail}</p>}
      {children}
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-2 flex h-9 items-center gap-2 rounded-[9px] px-3 text-[13px] font-medium hairline hover:bg-white/6">
          <RotateCw size={14} /> Search again
        </button>
      )}
    </div>
  );
}

function ProviderSheet({
  mediaType,
  title,
  value,
  onChange,
  onClose,
}: {
  mediaType: DownloadMedia['type'];
  title: string;
  value: readonly string[];
  onChange: (providers: string[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<string[]>([...value]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const apply = () => {
    onChange(draft);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 animate-fade-in bg-black/60 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Providers for ${title}`}
        className="relative flex max-h-[85dvh] w-full max-w-[460px] animate-fade-in flex-col gap-4 rounded-t-2xl bg-surface p-5 shadow-2xl shadow-black/60 hairline sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold tracking-tight">Providers for {title}</h3>
            <p className="text-[13px] text-muted">
              Only the selected providers are searched and used for episodes and batch downloads of this series.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink">
            <X size={18} />
          </button>
        </div>
        <ProviderPicker mediaType={mediaType} value={draft} onChange={setDraft} label="Allowed providers" />
        <div className="flex gap-2.5 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={apply} className="flex h-10 flex-1 items-center justify-center rounded-[10px] bg-ink px-4 text-sm font-semibold text-canvas hover:bg-white">
            {draft.length > 0 ? `Use ${draft.length} selected` : 'Use all providers'}
          </button>
          <button type="button" onClick={onClose} className="h-10 rounded-[10px] px-4 text-sm text-silver hairline hover:text-white">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
