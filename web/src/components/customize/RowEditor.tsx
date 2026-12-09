import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Plus, Search, X } from 'lucide-react';
import {
  LANGUAGES,
  MAX_TAGS,
  emptyFilter,
  parseTmdbListId,
  type DiscoverFilter,
  type DiscoverSort,
  type FindKind,
  type HomeRail,
  type MediaType,
  type RailSource,
  type Tag,
  type TitleSummary,
} from '@aether/shared';
import { findQuery, genresQuery, homeQuery, railQuery, searchQuery, userListQuery } from '../../lib/api';
import { img, tone } from '../../lib/format';
import { suggestTitle, useListItems } from '../../lib/home';
import { inputClass } from '../Field';
import { Block, Segmented, type FilterPatch } from './fields';
import { RegionFields, LengthFields } from './RegionFields';
import { TINT } from './tints';

export type BuilderKind = 'discover' | 'search' | 'tmdb-list' | 'custom';

export interface EditorResult {
  title: string;
  /** Absent when only the name changes (a chart, or a hand-picked list that edits itself). */
  source?: RailSource;
}

const NOTHING: RailSource = { kind: 'custom', items: [] };
const MIN_YEAR = 1888;
const MAX_YEAR = 2100;

const HEADINGS: Record<BuilderKind, string> = {
  discover: 'Filter row',
  search: 'Search row',
  'tmdb-list': 'TMDB list row',
  custom: 'Hand-picked row',
};

function useDebounced<T>(value: T, ms = 280): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

const yearOf = (text: string): number | null => {
  const n = Number(text);
  return text !== '' && Number.isInteger(n) && n >= MIN_YEAR && n <= MAX_YEAR ? n : null;
};

/** Builds a new row, or edits an existing one. Every kind shares the name field and a live preview. */
export function RowEditor({
  kind,
  rail,
  onSave,
  onCancel,
}: {
  kind: BuilderKind;
  /** Present when editing; absent when building. */
  rail?: HomeRail;
  onSave: (result: EditorResult) => void;
  onCancel: () => void;
}) {
  const start = rail?.source;
  const [title, setTitle] = useState(rail?.title ?? '');
  const [filter, setFilter] = useState<DiscoverFilter>(start?.kind === 'discover' ? start : emptyFilter());
  const [from, setFrom] = useState(start?.kind === 'discover' && start.yearFrom ? String(start.yearFrom) : '');
  const [to, setTo] = useState(start?.kind === 'discover' && start.yearTo ? String(start.yearTo) : '');
  const [text, setText] = useState(start?.kind === 'search' ? start.query : start?.kind === 'tmdb-list' ? String(start.listId) : '');

  const genres = useQuery(genresQuery(filter.type)).data ?? [];
  const listId = kind === 'tmdb-list' && text.trim() ? parseTmdbListId(text) : null;
  const list = useQuery(userListQuery(listId));

  const yearFrom = yearOf(from);
  const yearTo = yearOf(to);
  const yearsOk = (from === '' || yearFrom !== null) && (to === '' || yearTo !== null) && !(yearFrom && yearTo && yearFrom > yearTo);
  const full: DiscoverFilter = { ...filter, yearFrom, yearTo };

  let source: RailSource | null = null;
  let suggestion = '';
  if (rail && (rail.source.kind === 'builtin' || rail.source.kind === 'custom')) {
    source = rail.source;
    suggestion = rail.title;
  } else if (kind === 'discover') {
    source = yearsOk ? { kind: 'discover', ...full } : null;
    suggestion = suggestTitle(full, genres);
  } else if (kind === 'search') {
    const query = text.trim();
    source = query.length >= 2 ? { kind: 'search', query } : null;
    suggestion = query ? `“${query}”` : '';
  } else if (kind === 'tmdb-list') {
    source = listId !== null && list.data ? { kind: 'tmdb-list', listId } : null;
    suggestion = list.data?.name ?? '';
  } else {
    source = NOTHING;
    suggestion = 'My list';
  }

  const previewable = source !== null && (kind === 'discover' || kind === 'search');
  const preview = useQuery({ ...railQuery(source ?? NOTHING), enabled: previewable });
  const previewItems = kind === 'tmdb-list' ? list.data?.results : preview.data?.results;
  const previewBusy = kind === 'tmdb-list' ? list.isFetching && !list.data : previewable && preview.isPending;
  const previewError = kind === 'tmdb-list' ? (listId !== null && list.isError ? list.error : null) : preview.isError ? preview.error : null;

  const name = title.trim() || suggestion;
  const editsSource = !rail || (rail.source.kind !== 'builtin' && rail.source.kind !== 'custom');
  const canSave = !!name && source !== null;
  const heading = rail ? `Edit “${rail.title}”` : HEADINGS[kind];
  const patch = (p: FilterPatch) => setFilter((f) => ({ ...f, ...(typeof p === 'function' ? p(f) : p) }));

  return (
    <form
      className="flex min-h-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) onSave({ title: name, ...(editsSource && source ? { source } : {}) });
      }}
      aria-label={heading}
    >
      <div className="flex flex-col gap-5 p-4">
        <button type="button" onClick={onCancel} className="-ml-1 flex w-fit items-center gap-1.5 rounded-lg px-1 py-1 text-[13px] text-muted hover:text-ink">
          <ArrowLeft size={15} aria-hidden="true" /> Back
        </button>
        <h2 className="-mt-2 text-lg font-semibold tracking-tight">{heading}</h2>

        <Block label="Row title" htmlFor="row-title">
          <input
            id="row-title"
            className={`${inputClass} font-sans`}
            value={title}
            maxLength={80}
            placeholder={suggestion || 'Name this row'}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Block>

        {rail?.source.kind === 'builtin' && (
          <p className="rounded-xl bg-white/[0.04] p-3 text-[13px] text-dim hairline">
            This is one of TMDB’s own charts, so you can rename it, hide it or move it. To change what it shows, add a filter row instead.
          </p>
        )}

        {editsSource && kind === 'discover' && (
          <FilterFields filter={filter} genres={genres} patch={patch} from={from} to={to} setFrom={setFrom} setTo={setTo} yearsOk={yearsOk} />
        )}

        {editsSource && kind === 'search' && (
          <Block label="Search for" htmlFor="row-search" hint="Matches movie and series titles, like the search box at the top.">
            <input id="row-search" className={`${inputClass} font-sans`} value={text} maxLength={100} placeholder="star wars" autoFocus onChange={(e) => setText(e.target.value)} />
          </Block>
        )}

        {editsSource && kind === 'tmdb-list' && (
          <Block label="List link or number" htmlFor="row-list" hint="The list has to be public on themoviedb.org.">
            <input
              id="row-list"
              className={inputClass}
              value={text}
              placeholder="https://www.themoviedb.org/list/8500"
              spellCheck={false}
              autoComplete="off"
              autoFocus
              aria-invalid={!!text.trim() && listId === null}
              onChange={(e) => setText(e.target.value)}
            />
            {text.trim() && listId === null && <p className="text-xs text-amber">That is not a TMDB list link or number.</p>}
            {list.data && <p className="text-xs text-mint">Found “{list.data.name}” with {list.data.results.length} titles.</p>}
          </Block>
        )}

        {kind === 'custom' && !rail && (
          <p className="rounded-xl bg-white/[0.04] p-3 text-[13px] text-dim hairline">
            The row starts empty. Next you can search for titles to put in it, or add them from any movie or series page.
          </p>
        )}
        {rail?.source.kind === 'custom' && <CustomTitles railId={rail.id} />}

        {kind !== 'custom' && <Preview items={previewItems} busy={previewBusy} error={previewError} />}
      </div>

      <div className="sticky bottom-0 mt-auto flex gap-2.5 border-t border-hairline bg-canvas/80 p-3 backdrop-blur-md">
        <button
          type="submit"
          disabled={!canSave}
          className="h-11 flex-1 rounded-[10px] bg-ink px-4 font-semibold text-canvas hover:bg-white disabled:opacity-40 disabled:hover:bg-ink"
        >
          {rail ? 'Save changes' : kind === 'custom' ? 'Create row' : 'Add to home'}
        </button>
        <button type="button" onClick={onCancel} className="h-11 rounded-[10px] px-4 text-silver hairline hover:text-white">
          Cancel
        </button>
      </div>
    </form>
  );
}

function FilterFields({
  filter,
  genres,
  patch,
  from,
  to,
  setFrom,
  setTo,
  yearsOk,
}: {
  filter: DiscoverFilter;
  genres: { id: number; name: string }[];
  patch: (p: FilterPatch) => void;
  from: string;
  to: string;
  setFrom: (v: string) => void;
  setTo: (v: string) => void;
  yearsOk: boolean;
}) {
  const yearId = useId();
  // Tap once to include a genre, again to leave it out, a third time to clear it.
  const cycle = (id: number) =>
    patch((f) => {
      const out = f.excludeGenres ?? [];
      if (f.genres.includes(id)) return { genres: f.genres.filter((g) => g !== id), excludeGenres: out.length < 3 ? [...out, id] : out };
      if (out.includes(id)) return { excludeGenres: out.filter((g) => g !== id) };
      if (f.genres.length < 3) return { genres: [...f.genres, id] };
      return out.length < 3 ? { excludeGenres: [...out, id] } : {};
    });
  const tv = filter.type === 'tv';
  return (
    <>
      <Block label="Show me">
        <Segmented<MediaType>
          label="Type"
          value={filter.type}
          options={[
            { value: 'movie', label: 'Movies' },
            { value: 'tv', label: 'Series' },
          ]}
          // Movie and series genres, lengths and streaming services differ, and only movies have people and cinema releases.
          onChange={(type) =>
            patch((f) => ({
              type,
              genres: [],
              excludeGenres: [],
              people: type === 'tv' ? [] : f.people,
              releasedIn: type === 'tv' ? null : f.releasedIn,
              status: type === 'movie' ? null : f.status,
              runtimeMin: null,
              runtimeMax: null,
              availableIn: f.availableIn ? { ...f.availableIn, providers: [] } : f.availableIn,
            }))
          }
        />
      </Block>

      <Block label="Order">
        <Segmented<DiscoverSort>
          label="Order"
          value={filter.sort}
          options={[
            { value: 'popular', label: 'Popular' },
            { value: 'top-rated', label: 'Top rated' },
            { value: 'newest', label: 'Newest' },
          ]}
          onChange={(sort) => patch({ sort })}
        />
      </Block>

      <RegionFields filter={filter} patch={patch} />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-[13px] text-dim">
          Genres <span className="text-muted">· tap to include, tap again to leave out</span>
        </legend>
        <div className="flex flex-wrap gap-1.5">
          {genres.map((g) => {
            const state = filter.genres.includes(g.id) ? 'included' : (filter.excludeGenres ?? []).includes(g.id) ? 'left out' : 'off';
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={state !== 'off'}
                aria-label={`${g.name}, ${state === 'off' ? 'not set' : state}`}
                onClick={() => cycle(g.id)}
                className={`h-8 rounded-full px-3 text-[13px] hairline transition-colors ${
                  state === 'included'
                    ? 'border-accent/60 bg-accent/15 text-accent-soft'
                    : state === 'left out'
                      ? 'border-rose/50 bg-rose/10 text-rose line-through decoration-rose/60'
                      : 'text-silver hover:text-white'
                }`}
              >
                {g.name}
              </button>
            );
          })}
          {genres.length === 0 && <span className="text-[13px] text-muted">Loading genres…</span>}
        </div>
        <p className="text-xs text-muted">Up to 3 included (a title must match all) and 3 left out.</p>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <Block label={tv ? 'First aired from' : 'Released from'} htmlFor={`${yearId}-from`}>
          <input id={`${yearId}-from`} inputMode="numeric" maxLength={4} placeholder="Any year" className={`${inputClass} font-sans`} value={from} aria-invalid={!yearsOk} onChange={(e) => setFrom(e.target.value.replace(/\D/g, ''))} />
        </Block>
        <Block label="To" htmlFor={`${yearId}-to`}>
          <input id={`${yearId}-to`} inputMode="numeric" maxLength={4} placeholder="Any year" className={`${inputClass} font-sans`} value={to} aria-invalid={!yearsOk} onChange={(e) => setTo(e.target.value.replace(/\D/g, ''))} />
        </Block>
        {!yearsOk && <p className="col-span-2 -mt-1 text-xs text-amber">Years run from {MIN_YEAR} to {MAX_YEAR}, and “from” can’t be after “to”.</p>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Block label="Original language" htmlFor={`${yearId}-lang`}>
          <select id={`${yearId}-lang`} className={`${inputClass} font-sans`} value={filter.language ?? ''} onChange={(e) => patch({ language: e.target.value || null })}>
            <option value="">Any</option>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </Block>
        <Block label={`Rating ${filter.minRating ? `${filter.minRating}+` : 'any'}`} htmlFor={`${yearId}-rating`}>
          <input
            id={`${yearId}-rating`}
            type="range"
            min={0}
            max={9}
            step={0.5}
            value={filter.minRating ?? 0}
            onChange={(e) => patch({ minRating: Number(e.target.value) || null })}
            className="mt-3 h-1.5 w-full accent-accent"
          />
        </Block>
      </div>

      <LengthFields filter={filter} patch={patch} />

      <TagPicker kind="company" label="Studios" hint="Any of these studios" tags={filter.companies} onChange={(companies) => patch({ companies })} />
      <TagPicker kind="keyword" label="Keywords" hint="Any of these themes, like “time travel”" tags={filter.keywords} onChange={(keywords) => patch({ keywords })} />
      <TagPicker kind="person" label="People" hint={tv ? 'TMDB cannot filter series by person' : 'Movies with all of these people'} disabled={tv} tags={filter.people} onChange={(people) => patch({ people })} />
    </>
  );
}

/** Type a name, pick from what TMDB suggests, and it becomes a chip. */
function TagPicker({ kind, label, hint, tags, onChange, disabled }: { kind: FindKind; label: string; hint: string; tags: Tag[]; onChange: (t: Tag[]) => void; disabled?: boolean }) {
  const [text, setText] = useState('');
  const term = useDebounced(text.trim());
  const found = useQuery(findQuery(kind, term));
  const options = (term.length >= 2 ? (found.data ?? []) : []).filter((r) => !tags.some((t) => t.id === r.id)).slice(0, 6);
  const full = tags.length >= MAX_TAGS;
  const id = useId();

  return (
    <div className={`flex flex-col gap-1.5 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className="text-[13px] text-dim">
        {label} <span className="text-muted">· {hint}</span>
      </label>
      {tags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <li key={t.id} className="flex h-8 items-center gap-1 rounded-full bg-accent/15 pr-1 pl-3 text-[13px] text-accent-soft hairline">
              {t.name}
              <button type="button" onClick={() => onChange(tags.filter((x) => x.id !== t.id))} aria-label={`Remove ${t.name}`} className="grid size-6 place-items-center rounded-full hover:bg-white/10">
                <X size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && !disabled && (
        <>
          <input id={id} className={`${inputClass} font-sans`} value={text} placeholder={`Search ${label.toLowerCase()}`} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
          {options.length > 0 && (
            <ul className="flex flex-col overflow-hidden rounded-xl bg-sunken hairline">
              {options.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange([...tags, { id: o.id, name: o.name }]);
                      setText('');
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[13px] hover:bg-white/6"
                  >
                    <span className="truncate">{o.name}</span>
                    {o.hint && <span className="shrink-0 font-mono text-[11px] text-muted">{o.hint}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {term.length >= 2 && !found.isFetching && options.length === 0 && !found.isError && <p className="text-xs text-muted">No matches.</p>}
        </>
      )}
      {disabled && <input id={id} disabled className={inputClass} aria-label={label} />}
    </div>
  );
}

/** A hand-picked row: search TMDB, tap to add, tap × to remove. Each change saves at once. */
function CustomTitles({ railId }: { railId: string }) {
  const home = useQuery(homeQuery);
  const rail = home.data?.rails.find((r) => r.id === railId);
  const items = rail?.source.kind === 'custom' ? rail.source.items : [];
  const [text, setText] = useState('');
  const term = useDebounced(text.trim());
  const results = useQuery(searchQuery(term));
  const ops = useListItems();
  const busy = ops.add.isPending || ops.remove.isPending;
  const has = (t: { type: MediaType; id: number }) => items.some((i) => i.type === t.type && i.id === t.id);

  return (
    <div className="flex flex-col gap-4">
      <Block label="Add titles">
        <div className="flex h-11 items-center gap-2 rounded-[10px] bg-sunken px-3 hairline focus-within:border-accent/60">
          <Search size={15} className="shrink-0 text-muted" aria-hidden="true" />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search movies and series"
            aria-label="Search titles to add"
            className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted/70 sm:text-[13px]"
          />
        </div>
        {term.length > 0 && (results.data?.results ?? []).length > 0 && (
          <ul className="flex flex-col overflow-hidden rounded-xl bg-sunken hairline">
            {results.data!.results.slice(0, 6).map((t) => {
              const on = has(t);
              return (
                <li key={`${t.type}-${t.id}`}>
                  <TitleLine title={t}>
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={on}
                      aria-label={on ? `Remove ${t.title}` : `Add ${t.title}`}
                      onClick={() => (on ? ops.remove : ops.add).mutate({ listId: railId, type: t.type, tmdbId: t.id })}
                      className={`grid size-8 shrink-0 place-items-center rounded-full ${on ? 'bg-mint text-canvas' : 'bg-white/10 text-ink hover:bg-white/20'}`}
                    >
                      {on ? <Check size={15} strokeWidth={3} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                    </button>
                  </TitleLine>
                </li>
              );
            })}
          </ul>
        )}
      </Block>

      <Block label={`In this row (${items.length})`}>
        {items.length === 0 ? (
          <p className="rounded-xl bg-white/[0.04] p-3 text-[13px] text-muted hairline">Nothing yet. Search above and tap the plus.</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {items.map((i) => (
              <li key={`${i.type}-${i.id}`}>
                <TitleLine title={{ ...i, overview: '', backdrop: null }}>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Remove ${i.title}`}
                    onClick={() => ops.remove.mutate({ listId: railId, type: i.type, tmdbId: i.id })}
                    className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-white/8 hover:text-amber"
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </TitleLine>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  );
}

function TitleLine({ title, children }: { title: TitleSummary; children: React.ReactNode }) {
  const src = img(title.poster, 'w92');
  return (
    <div className="flex items-center gap-3 px-2 py-1.5">
      <div className="aspect-[2/3] h-11 shrink-0 overflow-hidden rounded-md hairline" style={{ background: tone(title.id) }}>
        {src && <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">{title.title}</p>
        <p className="font-mono text-[11px] text-muted">
          {title.year ?? '—'} · {title.type === 'movie' ? 'Movie' : 'Series'}
        </p>
      </div>
      {children}
    </div>
  );
}

function Preview({ items, busy, error }: { items?: TitleSummary[]; busy: boolean; error: unknown }) {
  if (error) {
    return (
      <p role="alert" className="text-[13px] text-amber">
        {error instanceof Error ? error.message : 'Could not load a preview.'}
      </p>
    );
  }
  if (busy) return <div className="h-[132px] animate-pulse rounded-xl bg-sunken" aria-busy="true" aria-label="Loading preview" />;
  if (!items) return null;
  if (items.length === 0) return <p className="text-[13px] text-muted">Nothing matches yet. Loosen a filter.</p>;
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-2 text-[13px] text-dim">
        <span className="size-1.5 rounded-full" style={{ background: TINT.custom }} aria-hidden="true" />
        Live preview
      </span>
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.slice(0, 12).map((t) => (
          <li key={`${t.type}-${t.id}`} className="relative aspect-[2/3] w-[84px] shrink-0 overflow-hidden rounded-lg hairline" style={{ background: tone(t.id) }}>
            {t.poster ? (
              <img src={img(t.poster, 'w342') ?? ''} alt={t.title} loading="lazy" decoding="async" className="size-full object-cover" />
            ) : (
              <span className="absolute inset-x-2 bottom-2 text-xs leading-tight font-semibold text-white/90">{t.title}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
