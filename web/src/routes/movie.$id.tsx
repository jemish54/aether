import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { libraryKey } from '@aether/shared';
import { AddToList } from '../components/AddToList';
import { Chip } from '../components/Chip';
import { Notice } from '../components/Notice';
import { StreamPanel } from '../components/StreamPanel';
import { TitleDetails } from '../components/TitleDetails';
import { TitleHero, TitleHeroSkeleton } from '../components/TitleHero';
import { siloLookupQuery, titleQuery } from '../lib/api';

export const Route = createFileRoute('/movie/$id')({
  loader: ({ context: { queryClient }, params }) => queryClient.ensureQueryData(titleQuery('movie', Number(params.id))),
  pendingComponent: TitleHeroSkeleton,
  errorComponent: ({ error }) => (
    <main className="mx-auto max-w-[1360px] px-4 py-10 sm:px-10">
      <Notice error={error} />
    </main>
  ),
  component: MoviePage,
});

function MoviePage() {
  const id = Number(Route.useParams().id);
  const { data: detail } = useQuery(titleQuery('movie', id));
  const silo = useQuery(siloLookupQuery([{ tmdbId: id, type: 'movie' }]));
  if (!detail) return <TitleHeroSkeleton />;
  const inSilo = silo.data?.items[libraryKey('movie', id)];

  return (
    <>
      <title>{`${detail.title} · Aether`}</title>
      <TitleHero
        detail={detail}
        actions={<AddToList type="movie" tmdbId={id} />}
        silo={
          inSilo ? (
            <Chip variant="mint">
              <Check size={11} strokeWidth={3} aria-hidden="true" />
              In Silo
            </Chip>
          ) : null
        }
      />
      <main className="mx-auto flex max-w-[1360px] px-4 pt-7 pb-24 sm:px-10">
        <StreamPanel
          heading="Streams"
          media={{ type: 'movie', tmdbId: id, title: detail.title, year: detail.year }}
        />
      </main>
      <TitleDetails detail={detail} />
    </>
  );
}
