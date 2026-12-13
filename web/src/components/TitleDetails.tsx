import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, User } from 'lucide-react';
import { LANGUAGES, type TitleDetail } from '@aether/shared';
import { img, runtime, tone } from '../lib/format';
import { Chip } from './Chip';
import { PosterCard } from './Poster';

const money = (n: number | null) =>
  n === null ? null : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${Math.round(n / 1e6)}M` : `$${Math.round(n / 1e3)}K`;

const longDate = (d: string | null) => {
  if (!d) return null;
  const t = Date.parse(d);
  return Number.isNaN(t) ? d : new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

const languageName = (code: string | null) => (code ? (LANGUAGES.find((l) => l.code === code)?.name ?? code.toUpperCase()) : null);

/** The full picture of a title: the facts, the cast, the trailer, the themes and what to watch next. */
export function TitleDetails({ detail }: { detail: TitleDetail }) {
  const tv = detail.type === 'tv';
  const facts: [string | null, React.ReactNode][] = [
    ['Original title', detail.originalTitle && detail.originalTitle !== detail.title ? detail.originalTitle : null],
    [tv ? 'First aired' : 'Released', longDate(detail.releaseDate)],
    [tv ? 'Status' : null, tv ? statusLine(detail) : null],
    ['Next episode', detail.nextEpisode ? `${detail.nextEpisode.season}×${detail.nextEpisode.number}${detail.nextEpisode.name ? ` · ${detail.nextEpisode.name}` : ''}${detail.nextEpisode.airDate ? ` · ${longDate(detail.nextEpisode.airDate)}` : ''}` : null],
    ['Last aired', tv && detail.status !== 'Returning Series' ? longDate(detail.lastAirDate) : null],
    ['Seasons', tv && detail.seasonCount ? `${detail.seasonCount} seasons, ${detail.episodeCount ?? '?'} episodes` : null],
    [tv ? 'Episode length' : 'Runtime', runtime(detail.runtime)],
    ['Language', languageName(detail.originalLanguage)],
    ['Also in', detail.languages.filter((l) => l !== languageName(detail.originalLanguage)).slice(0, 6).join(', ') || null],
    ['Made in', detail.countries.join(', ') || null],
    [tv ? 'Network' : null, tv ? detail.networks.join(', ') || null : null],
    ['Studios', detail.studios.join(', ') || null],
    ['Type', tv && detail.seriesType && detail.seriesType !== 'Scripted' ? detail.seriesType : null],
    ['Collection', detail.collection],
    ['Budget', money(detail.budget)],
    ['Box office', money(detail.revenue)],
    ['Rated', detail.certification],
    ['Score', detail.rating ? `${detail.rating.toFixed(1)} / 10 from ${detail.voteCount.toLocaleString()} votes` : null],
  ];
  const shown = facts.filter((f): f is [string, React.ReactNode] => !!f[0] && !!f[1]);

  return (
    <div className="mx-auto flex max-w-[1360px] flex-col gap-12 px-4 pt-4 pb-24 sm:px-10">
      {detail.trailer && <Trailer clip={detail.trailer} backdrop={detail.backdrop} title={detail.title} />}

      {detail.cast.length > 0 && (
        <Section title="Cast">
          <Scroller label="cast">
            {detail.cast.map((c) => (
              <li key={c.id} className="flex w-[104px] shrink-0 snap-start flex-col gap-2 sm:w-[120px]">
                <div className="relative aspect-[3/4] overflow-hidden rounded-xl hairline" style={{ background: tone(c.id) }}>
                  {c.photo ? (
                    <img src={img(c.photo, 'w185') ?? ''} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                  ) : (
                    <User className="absolute inset-0 m-auto text-white/25" size={32} aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium" title={c.name}>
                    {c.name}
                  </p>
                  {c.character && (
                    <p className="line-clamp-2 text-xs text-muted" title={c.character}>
                      {c.character}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </Scroller>
        </Section>
      )}

      {shown.length > 0 && (
        <Section title="Details">
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="font-mono text-[11px] tracking-wide text-muted uppercase">{k}</dt>
                <dd className="mt-1 text-[15px] text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      {(detail.makers.length > 0 || detail.writers.length > 0) && (
        <Section title="Crew">
          <div className="flex flex-wrap gap-x-10 gap-y-4">
            <People label={tv ? 'Created by' : 'Directed by'} people={detail.makers} />
            <People label="Written by" people={detail.writers} />
          </div>
        </Section>
      )}

      {detail.keywords.length > 0 && (
        <Section title="Themes">
          <ul className="flex flex-wrap gap-2">
            {detail.keywords.map((k) => (
              <li key={k}>
                <Chip variant="muted" className="!text-[12px]">
                  {k}
                </Chip>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {detail.recommendations.length > 0 && (
        <Section title="More like this">
          <Scroller label="recommendations">
            {detail.recommendations.map((t) => (
              <li key={`${t.type}-${t.id}`} className="w-[132px] shrink-0 sm:w-[156px]">
                <PosterCard title={t} />
              </li>
            ))}
          </Scroller>
        </Section>
      )}
    </div>
  );
}

function statusLine(d: TitleDetail): string {
  const base = d.status || '';
  if (d.status === 'Returning Series' && d.nextEpisode === null) return 'Returning, no date yet';
  return base;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

function People({ label, people }: { label: string; people: { id: number; name: string }[] }) {
  if (people.length === 0) return null;
  return (
    <div className="min-w-0">
      <p className="font-mono text-[11px] tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-1 text-[15px]">{people.map((p) => p.name).join(', ')}</p>
    </div>
  );
}

function Scroller({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const go = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <div className="group/scroll relative">
      <ul ref={ref} aria-label={label} className="-mx-4 flex snap-x gap-3.5 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mx-10 sm:px-10 [&::-webkit-scrollbar]:hidden">
        {children}
      </ul>
      <div className="pointer-events-none absolute inset-y-0 -inset-x-3 hidden items-center justify-between sm:flex">
        {([-1, 1] as const).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => go(d)}
            aria-label={`Scroll ${label} ${d < 0 ? 'left' : 'right'}`}
            className="pointer-events-auto grid size-9 place-items-center rounded-full bg-canvas/85 text-silver opacity-0 backdrop-blur-sm transition hairline group-hover/scroll:opacity-100 hover:text-white focus-visible:opacity-100"
          >
            {d < 0 ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Nothing is fetched from YouTube until play is pressed. */
function Trailer({ clip, backdrop, title }: { clip: { key: string; name: string }; backdrop: string | null; title: string }) {
  const [on, setOn] = useState(false);
  const still = img(backdrop, 'w780');
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold tracking-tight">Trailer</h2>
      <div className="relative aspect-video w-full max-w-[860px] overflow-hidden rounded-2xl bg-sunken hairline">
        {on ? (
          <iframe
            title={`${title}: ${clip.name}`}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(clip.key)}?autoplay=1&rel=0`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="absolute inset-0 size-full"
          />
        ) : (
          <button type="button" onClick={() => setOn(true)} className="group absolute inset-0 grid place-items-center" aria-label={`Play trailer: ${clip.name}`}>
            {still && <img src={still} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover opacity-60 transition-opacity group-hover:opacity-80" />}
            <span className="absolute inset-0 bg-gradient-to-t from-canvas/80 to-transparent" aria-hidden="true" />
            <span className="relative grid size-16 place-items-center rounded-full bg-white/95 text-canvas shadow-xl transition-transform group-hover:scale-105">
              <Play size={26} className="ml-1 fill-current" aria-hidden="true" />
            </span>
            <span className="absolute bottom-3 left-4 max-w-[80%] truncate font-mono text-xs text-silver">{clip.name}</span>
          </button>
        )}
      </div>
    </section>
  );
}
