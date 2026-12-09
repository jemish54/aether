import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RailSource, TitleSummary } from '@aether/shared';
import { railQuery } from '../../lib/api';
import { toSummary } from '../../lib/home';
import { img, tone } from '../../lib/format';

/** True once the element has scrolled near the viewport. Covers load their posters only when seen. */
export function useSeen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === 'undefined') return setSeen(true);
    const io = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && (setSeen(true), io.disconnect()),
      { rootMargin: '120px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

/** The first few titles of a row's source: from the hand-made list itself, or from TMDB once seen. */
export function useSamples(source: RailSource, enabled: boolean, count: number): { items: TitleSummary[]; pending: boolean } {
  const q = useQuery({ ...railQuery(source), enabled: enabled && source.kind !== 'custom' });
  if (source.kind === 'custom') return { items: source.items.slice(0, count).map(toSummary), pending: false };
  return { items: (q.data?.results ?? []).filter((t) => t.poster).slice(0, count), pending: enabled && q.isPending };
}

const FAN = [
  { rotate: -9, x: 0, y: 8, z: 1 },
  { rotate: -1, x: 34, y: 0, z: 2 },
  { rotate: 8, x: 68, y: 9, z: 3 },
];

/** Three posters fanned like a hand of cards. The cover's signature. */
export function PosterFan({ items, pending, className = '' }: { items: TitleSummary[]; pending: boolean; className?: string }) {
  return (
    <div className={`relative h-[78px] w-[118px] ${className}`} aria-hidden="true">
      {FAN.map((f, i) => {
        const t = items[i];
        const src = t ? img(t.poster, 'w342') : null;
        return (
          <div
            key={i}
            className={`absolute top-0 left-0 aspect-[2/3] h-[72px] origin-bottom overflow-hidden rounded-md border border-white/15 shadow-lg shadow-black/50 transition duration-500 ${pending || !t ? 'animate-pulse' : ''}`}
            style={{
              transform: `translate(${f.x}px, ${f.y}px) rotate(${f.rotate}deg)`,
              zIndex: f.z,
              background: t ? tone(t.id) : '#161924',
            }}
          >
            {src && <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" />}
          </div>
        );
      })}
    </div>
  );
}

/** A tight row of tiny posters: a track's thumbnail. */
export function PosterStrip({ items, pending, tint }: { items: TitleSummary[]; pending: boolean; tint: string }) {
  return (
    <div className="flex shrink-0 -space-x-2.5" aria-hidden="true">
      {[0, 1, 2].map((i) => {
        const t = items[i];
        const src = t ? img(t.poster, 'w92') : null;
        return (
          <div
            key={i}
            className={`aspect-[2/3] h-[42px] overflow-hidden rounded-[5px] border border-canvas shadow-md shadow-black/40 ${pending ? 'animate-pulse' : ''}`}
            style={{ background: t ? tone(t.id) : `${tint}22`, zIndex: 3 - i }}
          >
            {src && <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" />}
          </div>
        );
      })}
    </div>
  );
}
