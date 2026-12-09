import type { DiscoverFilter } from '@aether/shared';

/** A change to the filter: a few fields, or a function of the latest filter (so quick taps never use a stale one). */
export type FilterPatch = Partial<DiscoverFilter> | ((f: DiscoverFilter) => Partial<DiscoverFilter>);

export type PatchFilter = (p: FilterPatch) => void;

export function Block({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="text-[13px] text-dim">
          {label}
        </label>
      ) : (
        <span className="text-[13px] text-dim">{label}</span>
      )}
      {children}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-[10px] bg-sunken p-1 hairline">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`h-9 flex-1 rounded-lg px-3 text-[13px] transition-colors ${value === o.value ? 'bg-white/10 font-medium text-ink' : 'text-muted hover:text-ink'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
