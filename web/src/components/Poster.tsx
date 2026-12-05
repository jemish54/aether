import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Check, Star } from 'lucide-react';
import type { TitleSummary } from '@aether/shared';
import { img, tone } from '../lib/format';
import { Chip } from './Chip';

/** Artwork that fades from a blurred `w92` to the full size, with a toned fallback when TMDB has none. */
export function Artwork({
  path,
  size,
  alt,
  id,
  eager = false,
  className = '',
}: {
  path: string | null;
  size: 'w342' | 'w500' | 'w780' | 'w1280';
  alt: string;
  id: number;
  eager?: boolean;
  className?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const full = img(path, size);
  return (
    <div className={`absolute inset-0 ${className}`} style={{ background: tone(id) }}>
      {full ? (
        <>
          <img src={img(path, 'w92') ?? ''} alt="" aria-hidden="true" className="absolute inset-0 size-full scale-110 object-cover blur-lg" loading={eager ? 'eager' : 'lazy'} decoding="async" />
          <img
            src={full}
            alt={alt}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            onLoad={() => setLoaded(true)}
            className={`absolute inset-0 size-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          />
        </>
      ) : (
        <div aria-hidden="true" className="absolute -top-[30%] -right-[70%] aspect-square w-[150%] rounded-full border border-white/10" />
      )}
    </div>
  );
}

export function PosterCard({ title, inSilo, eager }: { title: TitleSummary; inSilo?: boolean; eager?: boolean }) {
  const to = title.type === 'movie' ? '/movie/$id' : '/tv/$id';
  return (
    <Link
      to={to}
      params={{ id: String(title.id) }}
      // relative: keeps the sr-only label inside the card. Without it the label anchors to the
      // page, and a long rail makes the whole page scroll sideways on phones.
      className="group relative flex snap-start flex-col gap-2.5 rounded-xl text-ink"
      viewTransition
    >
      <div className="relative aspect-[2/3] overflow-hidden rounded-xl hairline transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:border-white/20">
        <Artwork path={title.poster} size="w342" alt="" id={title.id} eager={eager} />
        {!title.poster && (
          <span className="absolute inset-x-3 bottom-3 text-[15px] leading-tight font-semibold tracking-tight text-white/92">
            {title.title}
          </span>
        )}
        <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-1">
          {title.rating ? (
            <Chip variant="solid">
              <Star size={10} className="fill-current" aria-hidden="true" />
              <span className="sr-only">Rating</span>
              {title.rating.toFixed(1)}
            </Chip>
          ) : (
            <span />
          )}
          {inSilo && (
            <Chip variant="solid" className="!text-mint">
              <Check size={11} strokeWidth={3} aria-hidden="true" />
              Silo
            </Chip>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 px-0.5">
        <span className="truncate text-[13px] font-medium">{title.title}</span>
        <span className="font-mono text-xs text-muted">
          {title.year ?? '—'}
          <span className="sr-only">, {title.type === 'movie' ? 'movie' : 'series'}</span>
        </span>
      </div>
    </Link>
  );
}

export function PosterSkeleton() {
  return (
    <div className="flex flex-col gap-2.5" aria-hidden="true">
      <div className="aspect-[2/3] animate-pulse rounded-xl bg-surface hairline" />
      <div className="h-3 w-3/4 animate-pulse rounded bg-surface" />
      <div className="h-3 w-10 animate-pulse rounded bg-surface" />
    </div>
  );
}
