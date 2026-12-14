import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { ChevronDown, ChevronRight, Film, HardDrive, LoaderCircle, RefreshCw, Search, Trash2, Tv, X } from 'lucide-react';
import type { LibraryDeleteResult, LibraryFile, LibraryKind, LibraryTitle } from '@aether/shared';
import { CleanerDelete, type Picked } from '../components/CleanerDelete';
import { Chip } from '../components/Chip';
import { Notice } from '../components/Notice';
import { ApiRequestError, libraryQuery, send } from '../lib/api';
import { bytes, episodeCode, img } from '../lib/format';
import { toast } from '../lib/toast';

export const Route = createFileRoute('/cleaner')({ component: CleanerPage });

type Tab = 'all' | LibraryKind;
type Sort = 'largest' | 'oldest' | 'newest' | 'name';

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'movie', label: 'Movies' },
  { id: 'series', label: 'Series' },
  { id: 'anime', label: 'Anime' },
];
const SORTS: { id: Sort; label: string }[] = [
  { id: 'largest', label: 'Largest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'newest', label: 'Newest first' },
  { id: 'name', label: 'Name' },
];

const keyOf = (root: string, path: string) => `${root}:${path}`;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function ago(iso: string): string {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));
  if (days < 1) return 'today';
  if (days < 31) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)} mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function CleanerPage() {
  const qc = useQueryClient();
  const { data, isPending, isError, error, isFetching, refetch } = useQuery(libraryQuery);
  const [tab, setTab] = useState<Tab>('all');
  const [sort, setSort] = useState<Sort>('largest');
  const [text, setText] = useState('');
  const [outsideOnly, setOutsideOnly] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<ReadonlyMap<string, Picked>>(new Map());
  const [confirming, setConfirming] = useState(false);
  const [forget, setForget] = useState(true);
  const [result, setResult] = useState<LibraryDeleteResult | null>(null);

  const titles = data?.titles ?? [];
  const counts = useMemo(() => {
    const c: Record<Tab, { n: number; bytes: number }> = { all: { n: 0, bytes: 0 }, movie: { n: 0, bytes: 0 }, series: { n: 0, bytes: 0 }, anime: { n: 0, bytes: 0 } };
    for (const t of titles) for (const k of ['all', t.kind] as const) (c[k].n++, (c[k].bytes += t.sizeBytes));
    return c;
  }, [titles]);

  const shown = useMemo(() => {
    const q = norm(text);
    const list = titles.filter((t) => (tab === 'all' || t.kind === tab) && (!outsideOnly || !t.viaAether) && (!q || norm(`${t.name} ${t.year ?? ''}`).includes(q)));
    const by: Record<Sort, (a: LibraryTitle, b: LibraryTitle) => number> = {
      largest: (a, b) => b.sizeBytes - a.sizeBytes,
      oldest: (a, b) => a.modified.localeCompare(b.modified),
      newest: (a, b) => b.modified.localeCompare(a.modified),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return [...list].sort(by[sort]);
  }, [titles, tab, text, sort, outsideOnly]);

  // ─── selection: a whole title, or single files in it, never both ───────────

  const edit = (fn: (m: Map<string, Picked>) => void) =>
    setPicked((cur) => {
      const next = new Map(cur);
      fn(next);
      return next;
    });
  const childPrefix = (t: LibraryTitle) => `${keyOf(t.root, t.path)}/`;
  const titlePick = (t: LibraryTitle): Picked => ({ key: keyOf(t.root, t.path), root: t.root, path: t.path, label: t.year ? `${t.name} (${t.year})` : t.name, sizeBytes: t.sizeBytes });
  const filePick = (t: LibraryTitle, f: LibraryFile): Picked => ({
    key: keyOf(t.root, f.path),
    root: t.root,
    path: f.path,
    label: `${t.name} · ${f.season !== null && f.episode !== null ? episodeCode(f.season, f.episode) : f.name}`,
    sizeBytes: f.sizeBytes,
  });
  const isTitlePicked = (t: LibraryTitle) => picked.has(keyOf(t.root, t.path));
  const pickedFiles = (t: LibraryTitle) => t.files.filter((f) => picked.has(keyOf(t.root, f.path)) && f.path !== t.path);

  const toggleTitle = (t: LibraryTitle) =>
    edit((m) => {
      const k = keyOf(t.root, t.path);
      if (m.has(k)) return void m.delete(k);
      for (const key of [...m.keys()]) if (key.startsWith(childPrefix(t))) m.delete(key);
      m.set(k, titlePick(t));
    });
  const toggleFiles = (t: LibraryTitle, files: LibraryFile[]) =>
    edit((m) => {
      const all = files.every((f) => m.has(keyOf(t.root, f.path)));
      for (const f of files) {
        if (all) m.delete(keyOf(t.root, f.path));
        else m.set(keyOf(t.root, f.path), filePick(t, f));
      }
    });
  const allShownPicked = shown.length > 0 && shown.every(isTitlePicked);
  const toggleShown = () =>
    edit((m) => {
      for (const t of shown) {
        const k = keyOf(t.root, t.path);
        if (allShownPicked) m.delete(k);
        else {
          for (const key of [...m.keys()]) if (key.startsWith(childPrefix(t))) m.delete(key);
          m.set(k, titlePick(t));
        }
      }
    });

  const picks = [...picked.values()];
  const pickedBytes = picks.reduce((n, p) => n + p.sizeBytes, 0);

  const del = useMutation({
    mutationFn: () => send<LibraryDeleteResult>('POST', '/library/delete', { items: picks.map((p) => ({ root: p.root, path: p.path })), forgetDownloads: forget }),
    onSuccess: (res) => {
      const gone = new Set(res.results.filter((r) => r.ok).map((r) => keyOf(r.root, r.path)));
      edit((m) => gone.forEach((k) => m.delete(k)));
      void qc.invalidateQueries({ queryKey: ['library'] });
      void qc.invalidateQueries({ queryKey: ['transfers'] });
      const failed = res.results.filter((r) => !r.ok);
      toast({ tone: failed.length ? 'error' : 'ok', title: `Freed ${bytes(res.freedBytes)}`, detail: failed.length ? `${failed.length} could not be deleted` : `${gone.size} deleted${res.scan === 'failed' ? '. Silo could not be told to rescan' : ''}` });
      void qc.invalidateQueries({ queryKey: ['silo'] });
      void qc.invalidateQueries({ queryKey: ['batches'] });
      // Stay open when there is more to say: kept items, stopped downloads, or Silo catching up.
      if (failed.length || res.batchEpisodes > 0 || res.scan !== 'skipped') setResult(res);
      else setConfirming(false);
    },
    onError: (err) => {
      toast({ tone: 'error', title: 'Delete failed', detail: err instanceof ApiRequestError ? err.message : 'Could not reach the Aether server' });
      setConfirming(false);
    },
  });
  const closeConfirm = () => {
    setConfirming(false);
    setResult(null);
  };

  const rootsBad = data && (!data.roots.movies.readable || !data.roots.series.readable);
  const notWritable = data && [data.roots.movies, data.roots.series].some((r) => r.readable && !r.writable);

  return (
    <main className="mx-auto flex max-w-[1360px] flex-col gap-5 px-4 pt-6 pb-32 sm:px-10 sm:pt-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Cleaner</h1>
          <p className="mt-1 text-sm text-dim">Everything on the media disk, including what Aether did not download. Pick what you have watched and delete it.</p>
        </div>
        <button type="button" onClick={() => void refetch()} disabled={isFetching} className="inline-flex h-10 items-center gap-2 rounded-[10px] px-3.5 text-sm font-medium text-silver hairline hover:text-white disabled:opacity-60">
          <RefreshCw size={15} className={isFetching ? 'animate-spin' : ''} /> Rescan disk
        </button>
      </div>

      {isError ? (
        <Notice error={error} />
      ) : isPending ? (
        <p className="flex items-center gap-2 text-dim">
          <LoaderCircle size={16} className="animate-spin" /> Reading the disk…
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-surface px-4 py-3 text-sm hairline">
            <span className="inline-flex items-center gap-2 text-silver">
              <HardDrive size={15} aria-hidden="true" /> {bytes(data.totalBytes)} in {counts.all.n} titles
            </span>
            {data.disk && (
              <span className="text-dim">
                {bytes(data.disk.freeBytes)} free of {bytes(data.disk.totalBytes)}
              </span>
            )}
            {data.enriching && (
              <span className="inline-flex items-center gap-2 text-muted">
                <LoaderCircle size={14} className="animate-spin" /> Matching posters and anime…
              </span>
            )}
          </div>

          {rootsBad && (
            <Notice title="Aether cannot see part of your media folders">
              <p className="text-sm text-dim">
                {(['movies', 'series'] as const).filter((r) => !data.roots[r].readable).map((r) => `${r}: ${data.roots[r].path}`).join(' · ')} is not readable. Aether needs the media disk mounted at the same path as in Settings (see the compose file), or fix the path in Settings.
              </p>
            </Notice>
          )}
          {notWritable && !rootsBad && (
            <p className="rounded-xl bg-amber/10 px-4 py-3 text-sm text-amber">
              Aether can read the media folders but not change them, so deleting will fail until it runs as the user that owns the files (PUID/PGID) and the mount is not read-only.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Kind">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${tab === t.id ? 'bg-white/8 font-medium text-ink' : 'text-muted hover:text-ink'}`}>
                  {t.label}
                  <span className="font-mono text-[11px] text-muted">
                    {counts[t.id].n} · {bytes(counts[t.id].bytes)}
                  </span>
                </button>
              ))}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <label className="relative">
                <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter by name" aria-label="Filter by name" className="h-10 w-44 rounded-[10px] bg-sunken pr-3 pl-8 text-base text-ink hairline outline-none placeholder:text-muted/70 focus:border-accent/60 sm:text-sm" />
              </label>
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort" className="h-10 rounded-[10px] bg-sunken px-3 text-base text-ink hairline outline-none sm:text-sm">
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button type="button" aria-pressed={outsideOnly} onClick={() => setOutsideOnly((v) => !v)} className={`h-10 rounded-[10px] px-3 text-sm hairline ${outsideOnly ? 'bg-accent/15 text-accent-soft' : 'text-silver hover:text-white'}`}>
                Not from Aether
              </button>
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="py-10 text-center text-dim">{titles.length === 0 ? 'No media found in the movies or series folder.' : 'Nothing matches that filter.'}</p>
          ) : (
            <ul className="divide-y divide-hairline overflow-hidden rounded-2xl bg-surface hairline">
              <li className="flex items-center gap-3 px-4 py-2.5 text-xs text-muted">
                <input type="checkbox" checked={allShownPicked} onChange={toggleShown} aria-label="Select everything shown" className="size-4 accent-[var(--color-accent)]" />
                <span>{shown.length} shown</span>
              </li>
              {shown.map((t) => (
                <TitleRow
                  key={t.id}
                  t={t}
                  expanded={open.has(t.id)}
                  onExpand={() => setOpen((cur) => (cur.has(t.id) ? new Set([...cur].filter((x) => x !== t.id)) : new Set([...cur, t.id])))}
                  titlePicked={isTitlePicked(t)}
                  someFiles={pickedFiles(t).length}
                  isFilePicked={(f) => picked.has(keyOf(t.root, f.path))}
                  onTitle={() => toggleTitle(t)}
                  onFiles={(files) => toggleFiles(t, files)}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {picks.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
          <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-3 px-4 py-3 sm:px-10">
            <p className="text-sm">
              <span className="font-semibold">{picks.length}</span> selected · <span className="font-mono">{bytes(pickedBytes)}</span>
            </p>
            <button type="button" onClick={() => setPicked(new Map())} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm text-muted hover:text-ink">
              <X size={14} /> Clear
            </button>
            <button type="button" onClick={() => setConfirming(true)} className="ml-auto inline-flex h-10 items-center gap-2 rounded-[10px] bg-rose px-4 text-sm font-semibold text-canvas hover:brightness-110">
              <Trash2 size={16} /> Delete…
            </button>
          </div>
        </div>
      )}
      {confirming && <CleanerDelete picks={picks} forget={forget} setForget={setForget} pending={del.isPending} result={result} onConfirm={() => del.mutate()} onClose={closeConfirm} />}
    </main>
  );
}

function TitleRow({
  t,
  expanded,
  onExpand,
  titlePicked,
  someFiles,
  isFilePicked,
  onTitle,
  onFiles,
}: {
  t: LibraryTitle;
  expanded: boolean;
  onExpand: () => void;
  titlePicked: boolean;
  someFiles: number;
  isFilePicked: (f: LibraryFile) => boolean;
  onTitle: () => void;
  onFiles: (files: LibraryFile[]) => void;
}) {
  const poster = img(t.poster, 'w92');
  const expandable = t.files.length > 1;
  const seasons = useMemo(() => {
    const by = new Map<number | null, LibraryFile[]>();
    for (const f of t.files) by.set(f.season, [...(by.get(f.season) ?? []), f]);
    return [...by.entries()].sort(([a], [b]) => (a ?? 1e9) - (b ?? 1e9));
  }, [t.files]);
  const Icon = t.root === 'movies' ? Film : Tv;

  return (
    <li>
      <div className="flex items-center gap-3 px-4 py-3">
        <input
          type="checkbox"
          checked={titlePicked}
          ref={(el) => {
            if (el) el.indeterminate = !titlePicked && someFiles > 0;
          }}
          onChange={onTitle}
          aria-label={`Select ${t.name}`}
          className="size-4 shrink-0 accent-[var(--color-accent)]"
        />
        <div className="grid h-14 w-10 shrink-0 place-items-center overflow-hidden rounded-md bg-sunken text-muted">
          {poster ? <img src={poster} alt="" loading="lazy" decoding="async" className="size-full object-cover" /> : <Icon size={16} aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {t.name} {t.year && <span className="font-normal text-muted">({t.year})</span>}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <Chip variant={t.kind === 'anime' ? 'accent' : 'muted'}>{t.kind}</Chip>
            {!t.viaAether && <Chip variant="outline" title="Aether has no download record for this">outside Aether</Chip>}
            <span>{t.files.length} {t.files.length === 1 ? 'video' : 'videos'}</span>
            <span>changed {ago(t.modified)}</span>
          </p>
        </div>
        <span className="shrink-0 font-mono text-sm text-silver">{bytes(t.sizeBytes)}</span>
        {expandable ? (
          <button type="button" onClick={onExpand} aria-expanded={expanded} aria-label={expanded ? `Hide files of ${t.name}` : `Show files of ${t.name}`} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink">
            {expanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
          </button>
        ) : (
          <span className="size-9 shrink-0" aria-hidden="true" />
        )}
      </div>
      {expanded && (
        <div className="border-t border-hairline bg-sunken/60 py-1 pr-4 pl-14">
          {seasons.map(([season, files]) => (
            <div key={season ?? 'other'} className="py-1">
              <label className="flex items-center gap-3 py-1.5 text-xs font-medium uppercase tracking-[0.06em] text-muted">
                <input type="checkbox" disabled={titlePicked} checked={titlePicked || files.every(isFilePicked)} onChange={() => onFiles(files)} aria-label={season === null ? 'Select other files' : `Select season ${season}`} className="size-4 accent-[var(--color-accent)]" />
                {season === null ? 'Files' : season === 0 ? 'Specials' : `Season ${season}`}
                <span className="font-mono normal-case">{bytes(files.reduce((n, f) => n + f.sizeBytes, 0))}</span>
              </label>
              <ul>
                {files.map((f) => (
                  <li key={f.path}>
                    <label className="flex items-center gap-3 py-1.5 text-sm">
                      <input type="checkbox" disabled={titlePicked} checked={titlePicked || isFilePicked(f)} onChange={() => onFiles([f])} aria-label={`Select ${f.name}`} className="size-4 shrink-0 accent-[var(--color-accent)]" />
                      <span className="w-14 shrink-0 font-mono text-xs text-muted">{f.season !== null && f.episode !== null ? episodeCode(f.season, f.episode) : f.episode !== null ? `E${f.episode}` : ''}</span>
                      <span className="min-w-0 flex-1 truncate text-dim" title={f.name}>
                        {f.name}
                      </span>
                      <span className="shrink-0 font-mono text-xs text-muted">{bytes(f.sizeBytes)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}
