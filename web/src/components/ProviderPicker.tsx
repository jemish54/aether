import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { normalizeProviders, type MediaType } from '@aether/shared';
import { pluginsQuery } from '../lib/api';
import { inputClass } from './Field';

/** Lists enabled, ready providers for `mediaType`, plus any names already selected. */
export function useAvailableProviders(mediaType: MediaType, selected: readonly string[] = []) {
  const plugins = useQuery(pluginsQuery);
  return useMemo(() => {
    const byKey = new Map<string, { name: string; kind: 'nuvio' | 'stremio' }>();
    for (const p of plugins.data?.providers ?? []) {
      if (!p.enabled || !p.ready || p.duplicateOf) continue;
      if (p.supportedTypes.length > 0 && !p.supportedTypes.includes(mediaType)) continue;
      const k = p.name.trim().toLowerCase();
      if (k && !byKey.has(k)) byKey.set(k, { name: p.name.trim(), kind: p.kind });
    }
    for (const raw of normalizeProviders(selected)) {
      const k = raw.toLowerCase();
      if (!byKey.has(k)) byKey.set(k, { name: raw, kind: 'nuvio' });
    }
    return {
      loading: plugins.isPending,
      providers: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [plugins.data, plugins.isPending, mediaType, selected]);
}

/**
 * Chip selector for pinning one or more providers (by name). An empty selection means
 * "any enabled provider". Shows a search box automatically when the list gets long.
 */
export function ProviderPicker({
  mediaType,
  value,
  onChange,
  label = 'Providers',
  hint,
}: {
  mediaType: MediaType;
  value: readonly string[];
  onChange: (next: string[]) => void;
  label?: string;
  hint?: string;
}) {
  const [filter, setFilter] = useState('');
  const { providers, loading } = useAvailableProviders(mediaType, value);
  const selected = useMemo(() => new Set(normalizeProviders(value).map((x) => x.toLowerCase())), [value]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q ? providers.filter((p) => p.name.toLowerCase().includes(q)) : providers;
    // Keep chosen providers first so they stay visible even in large repos.
    return [...list].sort((a, b) => Number(selected.has(b.name.toLowerCase())) - Number(selected.has(a.name.toLowerCase())) || a.name.localeCompare(b.name));
  }, [providers, filter, selected]);

  const toggle = (name: string) => {
    const k = name.toLowerCase();
    if (selected.has(k)) onChange(value.filter((x) => x.trim().toLowerCase() !== k));
    else onChange(normalizeProviders([...value, name]));
  };

  const chip = (on: boolean) =>
    `flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] hairline transition-colors ${on ? 'border-accent/60 bg-accent/15 text-accent-soft' : 'text-silver hover:text-white'}`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted">{label}</span>
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="text-xs text-muted hover:text-ink">
            Use any provider
          </button>
        )}
      </div>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      {providers.length > 8 && (
        <input
          type="search"
          aria-label="Filter providers"
          placeholder="Search providers…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className={`${inputClass} h-9 font-sans`}
          autoComplete="off"
          spellCheck={false}
        />
      )}
      {loading ? (
        <p className="text-xs text-muted">Loading providers…</p>
      ) : providers.length === 0 ? (
        <p className="text-xs text-muted">No enabled providers for this media type.</p>
      ) : visible.length === 0 ? (
        <p className="text-xs text-muted">No providers match “{filter}”.</p>
      ) : (
        <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto py-0.5" role="group" aria-label={label}>
          {visible.map((p) => {
            const on = selected.has(p.name.toLowerCase());
            return (
              <button key={p.name} type="button" aria-pressed={on} onClick={() => toggle(p.name)} className={chip(on)}>
                {p.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
