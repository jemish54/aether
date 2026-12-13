import { useState } from 'react';
import { Star } from 'lucide-react';
import type { TitleDetail } from '@aether/shared';
import { img, runtime } from '../lib/format';
import { Chip } from './Chip';
import { Artwork } from './Poster';

export function TitleHero({ detail, silo, actions }: { detail: TitleDetail; silo?: React.ReactNode; actions?: React.ReactNode }) {
  const [more, setMore] = useState(false);
  const backdrop = img(detail.backdrop, 'w1280');
  const seasons = detail.seasons.filter((s) => s.number > 0).length;
  return (
    <section className="relative border-b border-hairline bg-sunken">
      {backdrop && (
        <img src={backdrop} alt="" aria-hidden="true" className="absolute inset-0 size-full object-cover object-top opacity-45" />
      )}
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/75 to-canvas/20" />
      <div className="relative mx-auto flex max-w-[1360px] flex-wrap items-end gap-6 px-4 pt-16 pb-8 sm:gap-8 sm:px-10 sm:pt-28 sm:pb-10">
        <div className="relative aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-[14px] border border-white/10 shadow-2xl shadow-black/40 sm:w-[168px]">
          <Artwork path={detail.poster} size="w342" alt={`${detail.title} poster`} id={detail.id} eager />
        </div>
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-3.5 sm:max-w-[760px]">
          <h1 className="text-3xl leading-[1.04] font-semibold tracking-[-0.03em] text-balance sm:text-5xl">{detail.title}</h1>
          {detail.originalTitle && detail.originalTitle !== detail.title && <p className="-mt-1.5 font-mono text-xs text-muted">{detail.originalTitle}</p>}
          {detail.tagline && <p className="text-[15px] text-silver italic">{detail.tagline}</p>}
          <div className="flex flex-wrap gap-2">
            {detail.year && <Chip>{detail.year}</Chip>}
            {detail.certification && <Chip title="Age rating">{detail.certification}</Chip>}
            {detail.anime && <Chip variant="accent">Anime</Chip>}
            <Chip>
              {detail.type === 'movie' ? 'Movie' : `Series · ${seasons} ${seasons === 1 ? 'season' : 'seasons'}`}
            </Chip>
            {runtime(detail.runtime) && <Chip>{runtime(detail.runtime)}</Chip>}
            {detail.rating ? (
              <Chip>
                <Star size={10} className="fill-current" aria-hidden="true" />
                {detail.rating.toFixed(1)}
                {detail.voteCount > 0 && <span className="text-muted">({detail.voteCount >= 1000 ? `${(detail.voteCount / 1000).toFixed(1)}k` : detail.voteCount})</span>}
              </Chip>
            ) : null}
            {detail.status && detail.type === 'tv' && <Chip>{detail.status}</Chip>}
            {silo}
          </div>
          {detail.overview && (
            <div className="flex flex-col items-start gap-1">
              <p className={`text-[15px] leading-relaxed text-dim ${more ? '' : 'line-clamp-3'}`}>{detail.overview}</p>
              {detail.overview.length > 240 && (
                <button type="button" onClick={() => setMore((m) => !m)} className="text-[13px] font-medium text-silver hover:text-white">
                  {more ? 'Less' : 'More'}
                </button>
              )}
            </div>
          )}
          {detail.genres.length > 0 && <p className="font-mono text-xs text-muted">{detail.genres.join(' · ')}</p>}
          {(detail.makers.length > 0 || detail.cast.length > 0) && (
            <p className="text-[13px] text-dim">
              {detail.makers.length > 0 && (
                <>
                  <span className="text-muted">{detail.type === 'tv' ? 'Created by' : 'Directed by'}</span> {detail.makers.slice(0, 3).map((m) => m.name).join(', ')}
                </>
              )}
              {detail.makers.length > 0 && detail.cast.length > 0 && <span className="text-muted"> · </span>}
              {detail.cast.length > 0 && (
                <>
                  <span className="text-muted">Starring</span> {detail.cast.slice(0, 4).map((c) => c.name).join(', ')}
                </>
              )}
            </p>
          )}
          {actions}
        </div>
      </div>
    </section>
  );
}

export function TitleHeroSkeleton() {
  return (
    <section className="border-b border-hairline bg-sunken" aria-busy="true" aria-label="Loading title">
      <div className="mx-auto flex max-w-[1360px] items-end gap-8 px-4 pt-16 pb-8 sm:px-10 sm:pt-28 sm:pb-10">
        <div className="aspect-[2/3] w-28 animate-pulse rounded-[14px] bg-surface sm:w-[168px]" />
        <div className="flex flex-1 flex-col gap-4">
          <div className="h-10 w-2/3 animate-pulse rounded-lg bg-surface" />
          <div className="h-5 w-1/3 animate-pulse rounded bg-surface" />
          <div className="h-16 w-full max-w-[640px] animate-pulse rounded bg-surface" />
        </div>
      </div>
    </section>
  );
}
