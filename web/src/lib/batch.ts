import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MAX_BATCH_ITEMS, type Batch, type BatchAction, type BatchProfile, type Episode, type NewBatchBody, type SeriesStatus } from '@aether/shared';
import { ApiRequestError, send } from './api';
import { toast } from './toast';
import { upcoming } from './format';

const GB = (n: number) => (Number.isInteger(n) ? `${n} GB` : `${n.toFixed(1)} GB`);

/** The profile in a few words, for the one-click button: "1080p max · up to 3 GB · Japanese audio". */
export function describeProfile(p: BatchProfile): string {
  const parts: string[] = [];
  if (p.minResolution && p.maxResolution) parts.push(p.minResolution === p.maxResolution ? p.minResolution : `${p.minResolution} to ${p.maxResolution}`);
  else if (p.maxResolution) parts.push(`${p.maxResolution} max`);
  else if (p.minResolution) parts.push(`${p.minResolution} or better`);
  else parts.push('best quality');
  if (p.prefer === 'size') parts.push('smallest files');
  if (p.minSizeGb !== null && p.maxSizeGb !== null) parts.push(`${GB(p.minSizeGb)} to ${GB(p.maxSizeGb)}`);
  else if (p.maxSizeGb !== null) parts.push(`up to ${GB(p.maxSizeGb)}`);
  else if (p.minSizeGb !== null) parts.push(`at least ${GB(p.minSizeGb)}`);
  if (p.languages.length) parts.push(`${p.languages.slice(0, 2).join(', ')}${p.languages.length > 2 ? '…' : ''}${p.onlyLanguages ? ' only' : ' audio'}`);
  if (p.providers?.length) parts.push(`${p.providers.slice(0, 2).join(', ')}${p.providers.length > 2 ? ` +${p.providers.length - 2}` : ''} only`);
  return parts.join(' · ');
}

export interface Scope {
  /** Season numbers to include. */
  seasons: number[];
  /** Season 0, if the user asks for it. */
  specials: boolean;
  /** An episode range inside the chosen seasons, or null for all. */
  from: number | null;
  to: number | null;
  skipHave: boolean;
  skipUnaired: boolean;
  skipInFlight: boolean;
}

export interface Plan {
  items: NewBatchBody['items'];
  total: number;
  have: number;
  unaired: number;
  inFlight: number;
  tooMany: boolean;
}

/** Which episodes a scope covers, and why the others were left out. */
export function planBatch(
  episodes: readonly Episode[],
  scope: Scope,
  have: (season: number, episode: number) => boolean,
  inFlight: (season: number, episode: number) => boolean,
): Plan {
  const chosen = episodes.filter((e) => (e.season === 0 ? scope.specials : scope.seasons.includes(e.season)));
  const ranged = chosen.filter((e) => (scope.from === null || e.number >= scope.from) && (scope.to === null || e.number <= scope.to));
  let haveN = 0;
  let unaired = 0;
  let flying = 0;
  const items: Plan['items'] = [];
  for (const e of ranged) {
    if (scope.skipHave && have(e.season, e.number)) haveN++;
    else if (scope.skipUnaired && (upcoming(e.airDate) || !e.airDate)) unaired++;
    else if (scope.skipInFlight && inFlight(e.season, e.number)) flying++;
    else items.push({ season: e.season, episode: e.number, title: e.title.slice(0, 300) });
  }
  return { items, total: ranged.length, have: haveN, unaired, inFlight: flying, tooMany: items.length > MAX_BATCH_ITEMS };
}

export const defaultScope = (seasons: number[]): Scope => ({
  seasons: seasons.filter((n) => n > 0),
  // Season 0 is TMDB's "Specials": included only when asked for.
  specials: seasons.includes(0),
  from: null,
  to: null,
  skipHave: true,
  skipUnaired: true,
  skipInFlight: true,
});

export function useBatchActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['batches'] });
  const fail = (title: string) => (err: unknown) =>
    toast({ tone: 'error', title, detail: err instanceof ApiRequestError ? err.message : 'Could not reach the Aether server' });
  return {
    create: useMutation({
      mutationFn: (body: NewBatchBody) => send<Batch>('POST', '/batches', body),
      onSuccess: () => void refresh(),
      onError: fail('Batch not started'),
    }),
    act: useMutation({
      mutationFn: (v: { id: string; action: BatchAction }) => send<Batch>('POST', `/batches/${v.id}/${v.action}`),
      onSuccess: () => void refresh(),
      onError: fail('That did not work'),
    }),
    retryItem: useMutation({
      mutationFn: (v: { id: string; season: number; episode: number }) => send<Batch>('POST', `/batches/${v.id}/items/${v.season}/${v.episode}/retry`),
      onSuccess: () => void refresh(),
      onError: fail('That did not work'),
    }),
    raiseSize: useMutation({
      mutationFn: (v: { id: string; gb: number }) => send<Batch>('POST', `/batches/${v.id}/size-limit`, { gb: v.gb }),
      onSuccess: () => void refresh(),
      onError: fail('That did not work'),
    }),
    remove: useMutation({
      mutationFn: (id: string) => send<{ ok: true }>('DELETE', `/batches/${id}`),
      onSuccess: () => void refresh(),
      onError: fail('Could not remove the batch'),
    }),
  };
}

export const STATUS_WORDS: Record<SeriesStatus, string> = { returning: 'Still running', ended: 'Finished', canceled: 'Cancelled' };
