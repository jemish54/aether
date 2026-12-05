import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import type { Episode } from '@aether/shared';
import { episodeCode, runtime, upcoming } from '../lib/format';
import { Chip } from './Chip';

export function EpisodeList({
  episodes,
  selected,
  inSilo,
  inFlight,
  onSelect,
}: {
  episodes: Episode[];
  selected: number | undefined;
  inSilo: Set<number>;
  inFlight?: Set<number>;
  onSelect: (episode: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);

  // j / k move through episodes, like the stream list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'j' && e.key !== 'k') || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      // Inside the stream inspector, j/k move through streams instead.
      if (t.closest('[data-stream-panel]')) return;
      const i = episodes.findIndex((ep) => ep.number === selected);
      const next = episodes[Math.min(episodes.length - 1, Math.max(0, i + (e.key === 'j' ? 1 : -1)))];
      if (next && next.number !== selected) {
        e.preventDefault();
        onSelect(next.number);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [episodes, selected, onSelect]);

  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  return (
    <div ref={list} className="max-h-[min(70dvh,720px)] overflow-y-auto rounded-[14px] bg-surface hairline">
      {episodes.map((ep) => {
        const active = ep.number === selected;
        const have = inSilo.has(ep.number);
        const future = upcoming(ep.airDate);
        return (
          <button
            key={ep.number}
            type="button"
            aria-current={active}
            onClick={(e) => {
              onSelect(ep.number);
              revealStreams(e.currentTarget);
            }}
            className={`relative flex min-h-14 w-full items-center gap-3 border-b border-hairline px-4 py-2.5 text-left transition-colors last:border-b-0 hover:bg-[#151823] ${
              active ? 'bg-white/5 before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-accent' : ''
            }`}
          >
            <span className="w-[58px] shrink-0 font-mono text-xs text-muted">{episodeCode(ep.season, ep.number)}</span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className={`truncate font-medium ${future ? 'text-muted' : 'text-ink'}`}>{ep.title}</span>
              <span className="font-mono text-[11px] text-muted">
                {[runtime(ep.runtime), ep.airDate].filter(Boolean).join(' · ') || '—'}
              </span>
            </span>
            {have ? (
              <Chip variant="mint">
                <Check size={11} strokeWidth={3} aria-hidden="true" />
                Silo
              </Chip>
            ) : inFlight?.has(ep.number) ? (
              <Chip variant="muted" className="!text-accent-soft">Sent</Chip>
            ) : future ? (
              <Chip variant="muted">Upcoming</Chip>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function EpisodeListSkeleton() {
  return (
    <div className="overflow-hidden rounded-[14px] bg-surface hairline" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex h-14 items-center gap-3 border-b border-hairline px-4 last:border-b-0">
          <div className="h-3 w-12 animate-pulse rounded bg-raised" />
          <div className="h-3 flex-1 animate-pulse rounded bg-raised" />
        </div>
      ))}
    </div>
  );
}

/**
 * On narrow screens the stream panel sits below the whole season, so a tapped episode would
 * show its streams off-screen. When the panel is below the tapped row (stacked layout), bring
 * it into view; side by side, nothing moves.
 */
function revealStreams(row: HTMLElement) {
  requestAnimationFrame(() => {
    const panel = document.querySelector<HTMLElement>('[data-stream-panel]');
    if (!panel || panel.getBoundingClientRect().top <= row.getBoundingClientRect().bottom) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    panel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  });
}
