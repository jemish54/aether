import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import {
  BATCH_LANGUAGES,
  BATCH_RESOLUTIONS,
  DEFAULT_BATCH_PROFILE,
  DEFAULT_MOVIE_PROFILE,
  normalizeProviders,
  type BatchProfile,
  type BatchResolution,
  type Episode,
  type SeasonSummary,
} from '@aether/shared';
import { describeProfile, planBatch, defaultScope, useBatchActions, type Scope } from '../lib/batch';
import { toast } from '../lib/toast';
import { openTransfers } from '../lib/ui';
import { inputClass } from './Field';
import { ProviderPicker } from './ProviderPicker';
import { Switch } from './Switch';

const SIZE_STEPS: { label: string; gb: number | null }[] = [
  { label: 'No limit', gb: null },
  { label: '500 MB', gb: 0.5 },
  { label: '1 GB', gb: 1 },
  { label: '2 GB', gb: 2 },
  { label: '3 GB', gb: 3 },
  { label: '5 GB', gb: 5 },
  { label: '10 GB', gb: 10 },
];

/** Starting points. Each is a whole profile, so picking one replaces everything below it. */
const PRESETS: { id: string; label: string; hint: string; anime?: boolean; patch: Partial<BatchProfile> }[] = [
  { id: 'balanced', label: 'Balanced', hint: '1080p at most, up to 3 GB', patch: { maxResolution: '1080p', maxSizeGb: 3 } },
  { id: 'small', label: 'Small files', hint: '720p at most, up to 1 GB, smallest first', patch: { maxResolution: '720p', maxSizeGb: 1, prefer: 'size' } },
  { id: 'best', label: 'Best quality', hint: 'No size limit', patch: { maxSizeGb: null } },
  { id: 'sub', label: 'Anime, subbed', hint: 'Japanese audio, 1080p at most', anime: true, patch: { maxResolution: '1080p', maxSizeGb: 1.5, languages: ['Japanese'], onlyLanguages: false } },
  { id: 'dual', label: 'Anime, dub first', hint: 'English audio, then Japanese', anime: true, patch: { maxResolution: '1080p', maxSizeGb: 1.5, languages: ['English', 'Japanese'] } },
];

/** A film is one big file, so the steps run higher. */
const MOVIE_SIZE_STEPS: { label: string; gb: number | null }[] = [
  { label: 'No limit', gb: null },
  { label: '1 GB', gb: 1 },
  { label: '2 GB', gb: 2 },
  { label: '4 GB', gb: 4 },
  { label: '8 GB', gb: 8 },
  { label: '15 GB', gb: 15 },
  { label: '30 GB', gb: 30 },
];

const MOVIE_PRESETS: { id: string; label: string; hint: string; anime?: boolean; patch: Partial<BatchProfile> }[] = [
  { id: 'balanced', label: 'Balanced', hint: 'Best picture, up to 8 GB', patch: { maxSizeGb: 8 } },
  { id: 'small', label: 'Small file', hint: '1080p at most, up to 2.5 GB, smallest first', patch: { maxResolution: '1080p', maxSizeGb: 2.5, prefer: 'size' } },
  { id: 'hd', label: '1080p', hint: '1080p at most, up to 12 GB', patch: { maxResolution: '1080p', maxSizeGb: 12 } },
  { id: 'uhd', label: '4K', hint: '4K only, no size limit', patch: { minResolution: '4K', maxSizeGb: null } },
];

/** Words in a release name that say something about a film's picture or sound. */
const LOOK_TERMS = ['HDR', 'Dolby Vision', 'HEVC', 'Remux', 'BluRay', 'WEB-DL', 'Atmos'];
const AVOID_TERMS = ['hardsub', 'dubbed', '3D'];

const parseTerms = (text: string) =>
  [...new Set(text.split(',').map((t) => t.trim().slice(0, 40)).filter(Boolean))].slice(0, 12);

const parseGb = (text: string): number | null | undefined => {
  if (text.trim() === '') return null;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) && n >= 0.05 && n <= 500 ? n : undefined;
};

export function BatchDialog({
  movie = false,
  title,
  year,
  tmdbId,
  seasons = [],
  episodes = [],
  defaults,
  anime,
  have = () => false,
  pending = () => false,
  initialSeasons = [],
  onSaveSeriesProviders,
  onClose,
}: {
  /** A single film: no seasons or episodes to choose, and film-sized limits. */
  movie?: boolean;
  title: string;
  year: string | null;
  tmdbId: number;
  seasons?: SeasonSummary[];
  episodes?: readonly Episode[];
  defaults: BatchProfile;
  anime: boolean;
  have?: (season: number, episode: number) => boolean;
  pending?: (season: number, episode: number) => boolean;
  /** Seasons ticked at the start (the one being viewed, or all). */
  initialSeasons?: number[];
  /** Called when the user chooses to keep the selected providers for this series. */
  onSaveSeriesProviders?: (providers: string[]) => Promise<void> | void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [profile, setProfile] = useState<BatchProfile>(defaults);
  const [scope, setScope] = useState<Scope>(() => defaultScope(initialSeasons));
  const [saveDefault, setSaveDefault] = useState(false);
  const [saveSeriesProviders, setSaveSeriesProviders] = useState(false);
  const [preferText, setPreferText] = useState(defaults.preferTerms.join(', '));
  const [avoidText, setAvoidText] = useState(defaults.avoidTerms.join(', '));
  const [maxText, setMaxText] = useState(defaults.maxSizeGb === null ? '' : String(defaults.maxSizeGb));
  const [minText, setMinText] = useState(defaults.minSizeGb === null ? '' : String(defaults.minSizeGb));
  const { create } = useBatchActions();
  const id = useId();

  useEffect(() => {
    const last = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      last?.focus?.();
    };
  }, [onClose]);

  const patch = (p: Partial<BatchProfile>) => setProfile((cur) => ({ ...cur, ...p }));
  const real = seasons.filter((s) => s.number > 0);
  const hasSpecials = seasons.some((s) => s.number === 0);
  const plan = useMemo(
    () =>
      movie
        ? { items: [{ season: 0, episode: 0, title: title.slice(0, 300) }], total: 1, have: 0, unaired: 0, inFlight: 0, tooMany: false }
        : planBatch(episodes, scope, have, pending),
    [movie, title, episodes, scope, have, pending],
  );
  const presets = movie ? MOVIE_PRESETS : PRESETS;
  const sizeSteps = movie ? MOVIE_SIZE_STEPS : SIZE_STEPS;
  const baseProfile = movie ? DEFAULT_MOVIE_PROFILE : DEFAULT_BATCH_PROFILE;
  const oneSeason = scope.seasons.length === 1 && !scope.specials;

  const maxGb = parseGb(maxText);
  const minGb = parseGb(minText);
  const sizeOk = maxGb !== undefined && minGb !== undefined && !(maxGb !== null && minGb !== null && minGb > maxGb);
  const rangeOk = scope.from === null || scope.to === null || scope.from <= scope.to;
  const ready = plan.items.length > 0 && !plan.tooMany && sizeOk && rangeOk && profile.protocols.length > 0;

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    const next: BatchProfile = { ...baseProfile, ...p.patch, providers: profile.providers, retry: profile.retry };
    setProfile(next);
    setMaxText(next.maxSizeGb === null ? '' : String(next.maxSizeGb));
    setMinText('');
    setPreferText('');
    setAvoidText('');
  };

  const setSize = (gb: number | null) => {
    setMaxText(gb === null ? '' : String(gb));
  };

  const toggleSeason = (n: number) =>
    setScope((s) => ({ ...s, seasons: s.seasons.includes(n) ? s.seasons.filter((x) => x !== n) : [...s.seasons, n].sort((a, b) => a - b) }));

  const toggleLanguage = (lang: string) =>
    patch({ languages: profile.languages.includes(lang) ? profile.languages.filter((l) => l !== lang) : [...profile.languages, lang].slice(0, 12) });

  async function start() {
    const selectedProviders = normalizeProviders(profile.providers);
    const final: BatchProfile = {
      ...profile,
      providers: selectedProviders.length > 0 ? selectedProviders : undefined,
      maxSizeGb: maxGb ?? null,
      minSizeGb: minGb ?? null,
      preferTerms: parseTerms(preferText),
      avoidTerms: parseTerms(avoidText),
    };
    try {
      if (!movie && onSaveSeriesProviders && saveSeriesProviders) {
        await onSaveSeriesProviders(selectedProviders);
      }
      const batch = await create.mutateAsync({ kind: movie ? 'movie' : 'tv', tmdbId, title, year, items: plan.items, profile: final, saveAsDefault: saveDefault });
      toast({
        tone: 'ok',
        title: movie ? `Downloading ${title}` : `Downloading ${batch.items.filter((i) => i.state !== 'skipped').length} episodes`,
        detail: `Following: ${describeProfile(final)}`,
        action: { label: 'Transfers', run: () => openTransfers() },
      });
      onClose();
    } catch {
      /* the mutation already toasted the reason */
    }
  }

  const chip = (on: boolean) =>
    `flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] hairline transition-colors ${on ? 'border-accent/60 bg-accent/15 text-accent-soft' : 'text-silver hover:text-white'}`;
  const resOptions = ['', ...BATCH_RESOLUTIONS];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 animate-fade-in bg-black/60 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-h`}
        tabIndex={-1}
        className="relative flex max-h-[92dvh] w-full max-w-[640px] animate-fade-in flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl shadow-black/60 outline-none hairline sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
          <div className="min-w-0">
            <h2 id={`${id}-h`} className="text-lg font-semibold tracking-tight">
              Download {title}
            </h2>
            <p className="text-[13px] text-muted">
              {movie
                ? 'Aether finds the best match, follows these rules, and keeps trying until there is a working link.'
                : 'Aether finds the best match for every episode, follows these rules, and keeps trying until each one has a working link.'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-white/6 hover:text-ink">
            <X size={18} />
          </button>
        </div>

        <div className="flex flex-col gap-6 overflow-y-auto px-5 pb-4">
          <Group title="Start from">
            <div className="flex flex-wrap gap-1.5">
              {presets.filter((p) => !p.anime || anime).map((p) => (
                <button key={p.id} type="button" title={p.hint} onClick={() => applyPreset(p)} className={chip(false)}>
                  {p.label}
                </button>
              ))}
              <button type="button" title="Your saved defaults" onClick={() => { setProfile(defaults); setMaxText(defaults.maxSizeGb === null ? '' : String(defaults.maxSizeGb)); setMinText(defaults.minSizeGb === null ? '' : String(defaults.minSizeGb)); setPreferText(defaults.preferTerms.join(', ')); setAvoidText(defaults.avoidTerms.join(', ')); }} className={chip(false)}>
                My default
              </button>
            </div>
          </Group>

          {!movie && (
          <Group title="What to download">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Seasons">
              {real.map((s) => (
                <button key={s.number} type="button" aria-pressed={scope.seasons.includes(s.number)} onClick={() => toggleSeason(s.number)} className={chip(scope.seasons.includes(s.number))}>
                  Season {s.number}
                  <span className="font-mono text-[11px] opacity-70">{s.episodeCount}</span>
                </button>
              ))}
              {hasSpecials && (
                <button type="button" aria-pressed={scope.specials} onClick={() => setScope((s) => ({ ...s, specials: !s.specials }))} className={chip(scope.specials)}>
                  Specials
                </button>
              )}
              <button type="button" onClick={() => setScope((s) => ({ ...s, seasons: s.seasons.length === real.length ? [] : real.map((x) => x.number) }))} className="h-8 px-2 text-[13px] text-muted hover:text-ink">
                {scope.seasons.length === real.length ? 'Clear' : 'All seasons'}
              </button>
            </div>
            {oneSeason && (
              <div className="flex items-center gap-2 text-[13px] text-dim">
                Episodes
                <input aria-label="From episode" inputMode="numeric" placeholder="1" className={`${inputClass} h-9 w-20 font-sans`} value={scope.from ?? ''} onChange={(e) => setScope((s) => ({ ...s, from: e.target.value ? Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) : null }))} />
                to
                <input aria-label="To episode" inputMode="numeric" placeholder="last" className={`${inputClass} h-9 w-20 font-sans`} value={scope.to ?? ''} onChange={(e) => setScope((s) => ({ ...s, to: e.target.value ? Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) : null }))} />
                {!rangeOk && <span className="text-xs text-amber">“from” is after “to”</span>}
              </div>
            )}
            <Toggle label="Skip episodes already in Silo" on={scope.skipHave} set={(v) => setScope((s) => ({ ...s, skipHave: v }))} />
            <Toggle label="Skip episodes not aired yet" on={scope.skipUnaired} set={(v) => setScope((s) => ({ ...s, skipUnaired: v }))} />
            <Toggle label="Skip episodes already downloading" on={scope.skipInFlight} set={(v) => setScope((s) => ({ ...s, skipInFlight: v }))} />
          </Group>
          )}

          <Group title="Quality">
            <div className="grid grid-cols-2 gap-3">
              <Select label="At least" value={profile.minResolution ?? ''} options={resOptions} onChange={(v) => patch({ minResolution: (v || null) as BatchResolution | null })} empty="Any" />
              <Select label="At most" value={profile.maxResolution ?? ''} options={resOptions} onChange={(v) => patch({ maxResolution: (v || null) as BatchResolution | null })} empty="Any" />
            </div>
            <div role="radiogroup" aria-label="Within those limits" className="flex gap-1 rounded-[10px] bg-sunken p-1 hairline">
              {([['quality', 'Best picture'], ['size', 'Smallest file']] as const).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={profile.prefer === v} onClick={() => patch({ prefer: v })} className={`h-9 flex-1 rounded-lg px-3 text-[13px] transition-colors ${profile.prefer === v ? 'bg-white/10 font-medium text-ink' : 'text-muted hover:text-ink'}`}>
                  {label}
                </button>
              ))}
            </div>
          </Group>

          <Group title={movie ? 'File size' : 'File size per episode'}>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Largest file">
              {sizeSteps.map((s) => (
                <button key={s.label} type="button" aria-pressed={maxGb === s.gb} onClick={() => setSize(s.gb)} className={chip(maxGb === s.gb)}>
                  {s.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Largest (GB)" value={maxText} onChange={setMaxText} placeholder="No limit" bad={maxGb === undefined} />
              <Field label="Smallest (GB)" value={minText} onChange={setMinText} placeholder="No minimum" bad={minGb === undefined} />
            </div>
            {!sizeOk && <p className="text-xs text-amber">Sizes run from 0.05 to 500 GB, and the smallest can’t be above the largest.</p>}
            <Toggle label="Skip links that don’t say their size" on={profile.skipUnknownSize} set={(v) => patch({ skipUnknownSize: v })} />
          </Group>

          <Group title="Audio language" hint="Tap in order of preference. Without the switch below, a stream in another language is still used when none match.">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Languages">
              {BATCH_LANGUAGES.map((l) => {
                const n = profile.languages.indexOf(l);
                return (
                  <button key={l} type="button" aria-pressed={n !== -1} onClick={() => toggleLanguage(l)} className={chip(n !== -1)}>
                    {n !== -1 && <span className="grid size-4 place-items-center rounded-full bg-accent/30 font-mono text-[10px]">{n + 1}</span>}
                    {l}
                  </button>
                );
              })}
            </div>
            {profile.languages.length > 0 && <Toggle label="Only these languages (skip streams in others, or that don’t say)" on={profile.onlyLanguages} set={(v) => patch({ onlyLanguages: v })} />}
          </Group>

          <Group title="Where from">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Source types">
              {([['http', 'Direct links'], ['hls', 'HLS streams'], ['torrent', 'Torrents']] as const).map(([p, label]) => {
                const on = profile.protocols.includes(p);
                return (
                  <button key={p} type="button" aria-pressed={on} onClick={() => patch({ protocols: on ? profile.protocols.filter((x) => x !== p) : [...profile.protocols, p] })} className={chip(on)}>
                    {label}
                  </button>
                );
              })}
            </div>
            {profile.protocols.length === 0 && <p className="text-xs text-amber">Turn on at least one.</p>}
            {profile.protocols.includes('torrent') && (
              <Field label="Fewest seeders for a torrent" value={String(profile.minSeeders)} onChange={(v) => patch({ minSeeders: Math.min(10_000, Number(v.replace(/\D/g, '')) || 0) })} placeholder="0" />
            )}
            {!movie && <Toggle label="Keep to the same source across episodes, so the season looks alike" on={profile.consistent} set={(v) => patch({ consistent: v })} />}
            <div className="pt-1">
              <ProviderPicker
                mediaType={movie ? 'movie' : 'tv'}
                value={profile.providers ?? []}
                onChange={(providers) => patch({ providers })}
                label="Specific providers"
                hint={
                  movie
                    ? 'Leave empty to search every enabled provider, or pick the ones to use for this film.'
                    : 'Leave empty to search every enabled provider, or pick the ones to use for this series.'
                }
              />
            </div>
            {!movie && onSaveSeriesProviders && (
              <Toggle label="Keep these providers for this series" on={saveSeriesProviders} set={setSaveSeriesProviders} />
            )}
          </Group>

          <Group title="Fine tuning" hint="Words are matched in the release name, comma separated.">
            {movie && (
              <>
                <TermChips label="Prefer" terms={LOOK_TERMS} text={preferText} set={setPreferText} chip={chip} />
                <TermChips label="Avoid" terms={AVOID_TERMS} text={avoidText} set={setAvoidText} chip={chip} />
              </>
            )}
            <Field label="Prefer (a release group, a codec)" value={preferText} onChange={setPreferText} placeholder={movie ? 'YIFY, HEVC' : 'SubsPlease, HEVC'} />
            <Field label="Avoid" value={avoidText} onChange={setAvoidText} placeholder="hardsub, CAM" />
          </Group>

          <Group title="When a link is broken or missing">
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Try again every"
                value={String(profile.retry.everyMinutes)}
                options={['2', '5', '10', '30', '60', '180']}
                format={(v) => (Number(v) >= 60 ? `${Number(v) / 60} h` : `${v} min`)}
                onChange={(v) => patch({ retry: { ...profile.retry, everyMinutes: Number(v) } })}
              />
              <Select
                label="Give up after"
                value={profile.retry.maxAttempts === null ? '' : String(profile.retry.maxAttempts)}
                options={['', '3', '5', '10', '25']}
                empty="Never"
                format={(v) => `${v} tries`}
                onChange={(v) => patch({ retry: { ...profile.retry, maxAttempts: v ? Number(v) : null } })}
              />
            </div>
            <p className="text-xs text-muted">Waits grow up to six times that. A download that fails midway is swapped for the next best link, and a bad link is never used twice.</p>
          </Group>
        </div>

        <div className="flex flex-col gap-3 border-t border-hairline bg-canvas/60 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <p className="text-[13px] text-dim" aria-live="polite">
            {movie ? (
              <>
                <b className="font-semibold text-ink">1 film</b> · {describeProfile({ ...profile, maxSizeGb: maxGb ?? null, minSizeGb: minGb ?? null })}
              </>
            ) : (
              <>
                <b className="font-semibold text-ink">{plan.items.length}</b> {plan.items.length === 1 ? 'episode' : 'episodes'}
              </>
            )}
            {plan.have > 0 && ` · ${plan.have} in Silo`}
            {plan.unaired > 0 && ` · ${plan.unaired} not aired`}
            {plan.inFlight > 0 && ` · ${plan.inFlight} already coming`}
            {plan.tooMany && <span className="text-amber"> · too many at once, choose fewer seasons</span>}
          </p>
          <label className="flex items-center gap-2 text-[13px] text-dim">
            <Switch checked={saveDefault} onChange={setSaveDefault} label="Remember these rules for next time" />
            Remember these rules for next time
          </label>
          <div className="flex gap-2.5">
            <button type="button" disabled={!ready || create.isPending} onClick={() => void start()} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[10px] bg-ink px-4 font-semibold text-canvas hover:bg-white disabled:opacity-40 disabled:hover:bg-ink">
              {create.isPending ? 'Starting…' : <><Download size={16} aria-hidden="true" /> Start download</>}
            </button>
            <button type="button" onClick={onClose} className="h-11 rounded-[10px] px-4 text-silver hairline hover:text-white">
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Words that can be switched on and off with a tap, kept in the comma-separated field below them. */
function TermChips({ label, terms, text, set, chip }: { label: string; terms: string[]; text: string; set: (v: string) => void; chip: (on: boolean) => string }) {
  const have = parseTerms(text);
  const on = (t: string) => have.some((x) => x.toLowerCase() === t.toLowerCase());
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="w-12 text-xs text-muted">{label}</span>
      {terms.map((t) => (
        <button key={t} type="button" aria-pressed={on(t)} onClick={() => set((on(t) ? have.filter((x) => x.toLowerCase() !== t.toLowerCase()) : [...have, t]).join(', '))} className={chip(on(t))}>
          {t}
        </button>
      ))}
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div>
        <h3 className="text-[13px] font-medium text-ink">{title}</h3>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-[13px] text-dim">
      {label}
      <Switch checked={on} onChange={set} label={label} />
    </label>
  );
}

function Field({ label, value, onChange, placeholder, bad }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; bad?: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs text-muted">
        {label}
      </label>
      <input id={id} className={`${inputClass} font-sans`} value={value} placeholder={placeholder} aria-invalid={bad} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Select({ label, value, options, onChange, empty, format }: { label: string; value: string; options: string[]; onChange: (v: string) => void; empty?: string; format?: (v: string) => string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs text-muted">
        {label}
      </label>
      <select id={id} className={`${inputClass} font-sans`} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o === '' ? (empty ?? 'Any') : format ? format(o) : o}
          </option>
        ))}
      </select>
    </div>
  );
}

