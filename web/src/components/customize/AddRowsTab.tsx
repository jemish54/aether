import { useMemo, useState } from 'react';
import { Check, Link2, ListPlus, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { PRESET_CATEGORIES, ROW_PRESETS, type PresetCategory, type RowPreset } from '@aether/shared';
import { PosterFan, useSamples, useSeen } from './Posters';
import { TINT, cover } from './tints';
import type { BuilderKind } from './RowEditor';

const BUILD: { kind: BuilderKind; label: string; hint: string; icon: typeof Search }[] = [
  { kind: 'discover', label: 'Filter', hint: 'Genre, year, language, studio, person', icon: SlidersHorizontal },
  { kind: 'search', label: 'Search', hint: 'Keep a search as a row', icon: Search },
  { kind: 'tmdb-list', label: 'TMDB list', hint: 'Paste a list link', icon: Link2 },
  { kind: 'custom', label: 'Hand-picked', hint: 'Choose titles yourself', icon: ListPlus },
];

/** The catalogue: ready-made rows to add in one tap, and the way in to building your own. */
export function AddRowsTab({
  has,
  onAdd,
  onRemove,
  onBuild,
}: {
  has: (id: string) => boolean;
  onAdd: (preset: RowPreset) => void;
  onRemove: (id: string) => void;
  onBuild: (kind: BuilderKind) => void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<PresetCategory | 'all'>('all');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ROW_PRESETS.filter(
      (p) =>
        (category === 'all' || p.category === category) &&
        (!q || `${p.title} ${p.blurb} ${PRESET_CATEGORIES.find((c) => c.id === p.category)?.label}`.toLowerCase().includes(q)),
    );
  }, [query, category]);
  const grouped = category === 'all' && !query.trim();

  return (
    <div className="flex flex-col">
      <section aria-labelledby="build-own" className="m-3 rounded-2xl bg-gradient-to-br from-accent/20 via-accent/[0.06] to-transparent p-px">
        <div className="rounded-[15px] bg-canvas/80 p-3.5">
          <h3 id="build-own" className="text-[13px] font-semibold tracking-tight">
            Build your own
          </h3>
          <p className="mb-3 text-xs text-muted">Anything TMDB can show, as a row.</p>
          <div className="grid grid-cols-2 gap-2">
            {BUILD.map(({ kind, label, hint, icon: Icon }) => (
              <button
                key={kind}
                type="button"
                onClick={() => onBuild(kind)}
                className="group flex flex-col items-start gap-1 rounded-xl bg-white/[0.04] p-2.5 text-left hairline transition hover:-translate-y-px hover:bg-white/[0.08] hover:border-accent/40"
              >
                <Icon size={16} className="text-accent-soft" aria-hidden="true" />
                <span className="text-[13px] font-medium">{label}</span>
                <span className="text-[11px] leading-snug text-muted">{hint}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="sticky top-0 z-10 flex flex-col gap-2 bg-canvas/70 px-3 pt-1 pb-2 backdrop-blur-md">
        <div className="flex h-10 items-center gap-2 rounded-[10px] bg-sunken px-3 hairline focus-within:border-accent/60">
          <Search size={15} className="shrink-0 text-muted" aria-hidden="true" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${ROW_PRESETS.length} ready-made rows`}
            aria-label="Search ready-made rows"
            className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted/70 sm:text-[13px]"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="text-muted hover:text-ink">
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </div>
        <div role="tablist" aria-label="Category" className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {[{ id: 'all' as const, label: 'All' }, ...PRESET_CATEGORIES].map((c) => {
            const on = category === c.id;
            const tint = c.id === 'all' ? '#c9ced8' : TINT[c.id];
            return (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setCategory(c.id)}
                className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors hairline ${on ? 'bg-white/10 font-medium text-ink' : 'text-muted hover:text-ink'}`}
              >
                <span className="size-1.5 rounded-full" style={{ background: tint }} aria-hidden="true" />
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2 px-3 pb-4">
        {shown.length === 0 && (
          <p className="px-2 py-10 text-center text-[13px] text-muted">
            Nothing matches “{query}”. Try a genre, a language or a decade, or build it yourself above.
          </p>
        )}
        {shown.map((preset, i) => (
          <div key={preset.id} className="contents">
            {grouped && (i === 0 || shown[i - 1]!.category !== preset.category) && (
              <h3 className="mt-3 flex items-center gap-2 px-1 font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
                <span className="size-1.5 rounded-full" style={{ background: TINT[preset.category] }} aria-hidden="true" />
                {PRESET_CATEGORIES.find((c) => c.id === preset.category)?.label}
              </h3>
            )}
            <PresetCard preset={preset} added={has(preset.id)} onAdd={() => onAdd(preset)} onRemove={() => onRemove(preset.id)} />
          </div>
        ))}
      </div>
    </div>
  );
}

function PresetCard({ preset, added, onAdd, onRemove }: { preset: RowPreset; added: boolean; onAdd: () => void; onRemove: () => void }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const { items, pending } = useSamples(preset.source, seen, 3);
  const tint = TINT[preset.category];
  return (
    <div
      ref={ref}
      className="group relative flex min-h-[92px] items-stretch overflow-hidden rounded-2xl hairline transition-[transform,border-color] duration-200 hover:-translate-y-px hover:border-white/20"
      style={{ background: cover(tint) }}
    >
      <svg viewBox="0 0 240 100" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" className="pointer-events-none absolute inset-0 size-full opacity-60">
        <ellipse cx="190" cy="50" rx="120" ry="38" transform="rotate(-18 190 50)" fill="none" stroke={tint} strokeOpacity="0.28" />
        <ellipse cx="190" cy="50" rx="78" ry="24" transform="rotate(-18 190 50)" fill="none" stroke="#fff" strokeOpacity="0.08" />
      </svg>
      <div className="relative flex min-w-0 flex-1 flex-col justify-center gap-1 py-3 pr-2 pl-4">
        <h4 className="truncate text-[15px] leading-tight font-semibold tracking-tight">{preset.title}</h4>
        <p className="line-clamp-2 text-xs leading-snug text-dim">{preset.blurb}</p>
      </div>
      <div className="relative flex shrink-0 items-center pl-1 max-[380px]:hidden">
        <PosterFan items={items} pending={pending} className="origin-right scale-[0.82]" />
      </div>
      <div className="relative flex shrink-0 items-center px-3">
        <button
          type="button"
          onClick={added ? onRemove : onAdd}
          aria-pressed={added}
          aria-label={added ? `Remove ${preset.title} from home` : `Add ${preset.title} to home`}
          title={added ? 'On your home page. Tap to remove.' : 'Add to home'}
          className={`grid size-9 place-items-center rounded-full transition-colors ${added ? 'bg-mint text-canvas' : 'bg-white/90 text-canvas hover:bg-white'}`}
        >
          {added ? <Check key="on" size={16} strokeWidth={3} className="animate-pop" aria-hidden="true" /> : <Plus size={18} strokeWidth={2.5} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
