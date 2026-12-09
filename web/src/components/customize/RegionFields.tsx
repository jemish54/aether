import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { COUNTRIES, MAX_PROVIDERS, type DiscoverFilter, type Monetization, type SeriesStatus } from '@aether/shared';
import { providersQuery } from '../../lib/api';
import { img } from '../../lib/format';
import { lengthText } from '../../lib/home';
import { inputClass } from '../Field';
import { Block, Segmented, type PatchFilter } from './fields';

type Mode = 'any' | 'made' | 'streaming' | 'cinema';

const modeOf = (f: DiscoverFilter): Mode => (f.availableIn ? 'streaming' : f.originCountry ? 'made' : f.type === 'movie' && f.releasedIn ? 'cinema' : 'any');

/** The country a new region starts on: the browser's own, when the list has it. */
function guessCountry(): string {
  const tag = typeof navigator === 'undefined' ? '' : (navigator.language ?? '');
  const code = /-([A-Za-z]{2})\b/.exec(tag)?.[1]?.toUpperCase();
  return COUNTRIES.some((c) => c.code === code) ? code! : 'US';
}

const KINDS: { value: Monetization; label: string }[] = [
  { value: 'flatrate', label: 'Subscription' },
  { value: 'free', label: 'Free' },
  { value: 'ads', label: 'With ads' },
  { value: 'rent', label: 'Rent' },
  { value: 'buy', label: 'Buy' },
];

const HINT: Record<Mode, string> = {
  any: 'Titles from everywhere.',
  made: 'Produced in this country, in any language.',
  streaming: 'Titles you can watch there. Pick services to narrow it.',
  cinema: 'Films released in cinemas there.',
};

/** Where a title is made, shown or streamed. One mode at a time keeps it easy to read. */
export function RegionFields({ filter, patch }: { filter: DiscoverFilter; patch: PatchFilter }) {
  const id = useId();
  const mode = modeOf(filter);
  const country = filter.availableIn?.country ?? filter.originCountry ?? filter.releasedIn ?? guessCountry();
  const providers = useQuery(providersQuery(filter.type, mode === 'streaming' ? country : null));
  const where = filter.availableIn;

  const choose = (next: Mode, code = country) =>
    patch({
      originCountry: next === 'made' ? code : null,
      releasedIn: next === 'cinema' ? code : null,
      availableIn: next === 'streaming' ? { country: code, providers: [], kinds: ['flatrate', 'free', 'ads'] } : null,
    });
  const setCountry = (code: string) =>
    patch({
      originCountry: mode === 'made' ? code : null,
      releasedIn: mode === 'cinema' ? code : null,
      // Services differ by country, so the old picks no longer apply.
      availableIn: mode === 'streaming' ? { country: code, providers: [], kinds: where?.kinds ?? [] } : null,
    });
  const toggleProvider = (p: { id: number; name: string }) =>
    patch((f) => {
      const a = f.availableIn;
      if (!a) return {};
      const on = a.providers.some((x) => x.id === p.id);
      if (!on && a.providers.length >= MAX_PROVIDERS) return {};
      return { availableIn: { ...a, providers: on ? a.providers.filter((x) => x.id !== p.id) : [...a.providers, { id: p.id, name: p.name }] } };
    });
  const toggleKind = (kind: Monetization) =>
    patch((f) => {
      const a = f.availableIn;
      if (!a) return {};
      return { availableIn: { ...a, kinds: a.kinds.includes(kind) ? a.kinds.filter((k) => k !== kind) : [...a.kinds, kind] } };
    });

  const options: { value: Mode; label: string }[] = [
    { value: 'any', label: 'Anywhere' },
    { value: 'made', label: 'Made in' },
    { value: 'streaming', label: 'Streaming' },
    ...(filter.type === 'movie' ? [{ value: 'cinema' as const, label: 'In cinemas' }] : []),
  ];

  return (
    <div className="flex flex-col gap-3">
      <Block label="Region" hint={HINT[mode]}>
        <Segmented<Mode> label="Region" value={mode} options={options} onChange={(m) => choose(m)} />
      </Block>

      {mode !== 'any' && (
        <Block label="Country" htmlFor={`${id}-country`}>
          <select id={`${id}-country`} className={`${inputClass} font-sans`} value={country} onChange={(e) => setCountry(e.target.value)}>
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </Block>
      )}

      {mode === 'streaming' && where && (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-[13px] text-dim">
              Services <span className="text-muted">· up to {MAX_PROVIDERS}, any of them</span>
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {(providers.data ?? []).map((p) => {
                const on = where.providers.some((x) => x.id === p.id);
                const logo = img(p.logo, 'w45');
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleProvider(p)}
                    className={`flex h-8 items-center gap-1.5 rounded-full pr-3 pl-1 text-[13px] hairline transition-colors ${on ? 'border-accent/60 bg-accent/15 text-accent-soft' : 'text-silver hover:text-white'}`}
                  >
                    {logo ? <img src={logo} alt="" width={22} height={22} loading="lazy" decoding="async" className="size-[22px] rounded-full" /> : <span className="size-[22px]" />}
                    {p.name}
                  </button>
                );
              })}
              {providers.isPending && <span className="text-[13px] text-muted">Loading services…</span>}
              {providers.isError && <span className="text-[13px] text-amber">Could not load services. Any service still works.</span>}
              {providers.data?.length === 0 && <span className="text-[13px] text-muted">TMDB lists no services here.</span>}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-[13px] text-dim">
              Ways to watch <span className="text-muted">· none picked means any</span>
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {KINDS.map((k) => {
                const on = where.kinds.includes(k.value);
                return (
                  <button
                    key={k.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleKind(k.value)}
                    className={`h-8 rounded-full px-3 text-[13px] hairline transition-colors ${on ? 'border-accent/60 bg-accent/15 text-accent-soft' : 'text-silver hover:text-white'}`}
                  >
                    {k.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        </>
      )}

      {mode !== 'any' && filter.sort === 'popular' && (
        <p className="rounded-xl bg-white/[0.04] p-3 text-xs text-muted hairline">
          “Popular” is TMDB’s worldwide popularity, narrowed to this region. TMDB has no popularity chart for a single country.
        </p>
      )}
    </div>
  );
}

const RUN: Record<DiscoverFilter['type'], { label: string; min: number | null; max: number | null }[]> = {
  movie: [
    { label: 'Under 90 min', min: null, max: 89 },
    { label: '90 to 150 min', min: 90, max: 150 },
    { label: 'Over 150 min', min: 151, max: null },
  ],
  tv: [
    { label: 'Under 30 min', min: null, max: 29 },
    { label: '30 to 60 min', min: 30, max: 60 },
    { label: 'Over 60 min', min: 61, max: null },
  ],
};

const STATUS: { value: SeriesStatus | 'any'; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'returning', label: 'Still running' },
  { value: 'ended', label: 'Finished' },
  { value: 'canceled', label: 'Cancelled' },
];

/** How long a film or an episode runs, and, for series, whether it is still on the air. */
export function LengthFields({ filter, patch }: { filter: DiscoverFilter; patch: PatchFilter }) {
  const min = filter.runtimeMin ?? null;
  const max = filter.runtimeMax ?? null;
  const set = (a: number | null, b: number | null) => patch({ runtimeMin: a, runtimeMax: b });
  const options = RUN[filter.type];
  const matched = options.some((o) => o.min === min && o.max === max);
  const custom = (min || max) && !matched ? lengthText(filter) : '';
  const chip = (on: boolean) => `h-8 rounded-full px-3 text-[13px] hairline transition-colors ${on ? 'border-accent/60 bg-accent/15 text-accent-soft' : 'text-silver hover:text-white'}`;

  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-[13px] text-dim">{filter.type === 'movie' ? 'Length' : 'Episode length'}</legend>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={!min && !max} onClick={() => set(null, null)} className={chip(!min && !max)}>
            Any
          </button>
          {options.map((o) => {
            const on = o.min === min && o.max === max;
            return (
              <button key={o.label} type="button" aria-pressed={on} onClick={() => set(o.min, o.max)} className={chip(on)}>
                {o.label}
              </button>
            );
          })}
          {custom && (
            <button type="button" aria-pressed onClick={() => set(null, null)} className={chip(true)} title="Tap to clear">
              {custom}
            </button>
          )}
        </div>
      </fieldset>

      {filter.type === 'tv' && (
        <Block label="Series status">
          <Segmented<SeriesStatus | 'any'>
            label="Series status"
            value={filter.status ?? 'any'}
            options={STATUS}
            onChange={(v) => patch({ status: v === 'any' ? null : v })}
          />
        </Block>
      )}
    </>
  );
}
