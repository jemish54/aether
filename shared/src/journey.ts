/**
 * The journey of a title from "asked for" to "in Silo", worked out from what Aether already knows:
 * Gopeed's tasks and the batch engine's episodes. Pure, so the Transfers list and its tests share it.
 *
 *   find ──▶ dl ──▶ land ──▶ silo          need: a person can help (a link that will not work,
 *   Finding  Downloading  Landing  In Silo       a size limit in the way, a failed download)
 *
 * Landing is a finished file waiting for Silo to scan it.
 */
import type { Batch, BatchItem } from './batch.js';
import type { Transfer } from './downloads.js';

export type Stage = 'find' | 'dl' | 'land' | 'silo' | 'need';
export const STAGES: readonly Stage[] = ['find', 'dl', 'land', 'silo'];
export const STAGE_WORDS: Record<Stage, string> = { find: 'Finding', dl: 'Downloading', land: 'Landing', silo: 'In Silo', need: 'Needs you' };

/** After this many failed tries a waiting episode asks for help instead of silently retrying. */
export const NEEDS_HELP_AFTER = 3;

export interface JourneyItem {
  stage: Stage;
  /** Null for a film or a file without an episode. */
  season: number | null;
  episode: number | null;
  /** In plain words, when there is something to say: why it waits, what failed. */
  note: string;
  /** The Gopeed task, when there is one. */
  taskId: string | null;
  progress: number | null;
  etaSeconds: number | null;
  suggestGb: number | null;
}

export interface JourneyTitle {
  key: string;
  kind: 'movie' | 'tv' | 'file';
  tmdbId: number | null;
  title: string;
  year: string | null;
  items: JourneyItem[];
  counts: Record<Stage, number>;
  /** The stage that best describes the title right now. */
  lead: Stage;
  /** Longest wait among running downloads, in seconds. */
  etaSeconds: number | null;
  /** Batches that still hold episodes of this title. */
  batchIds: string[];
  /** Gopeed tasks that belong to no batch (sent by hand). */
  looseTaskIds: string[];
  /** When anything about it last happened, for ordering. */
  latest: string;
}

const emptyCounts = (): Record<Stage, number> => ({ find: 0, dl: 0, land: 0, silo: 0, need: 0 });
const ORDER: Stage[] = ['need', 'dl', 'land', 'find', 'silo'];

/** What a Gopeed task says about where its file is. */
export function taskStage(t: Transfer): { stage: Stage; note: string } {
  switch (t.status) {
    case 'running':
      return { stage: 'dl', note: '' };
    case 'pause':
      return { stage: 'dl', note: 'Paused' };
    case 'wait':
    case 'ready':
      return { stage: 'dl', note: 'Queued in Gopeed' };
    case 'error':
      return { stage: 'need', note: 'The download failed' };
    case 'done':
      if (t.scan === 'pending') return { stage: 'land', note: 'Finished. Waiting for Silo to scan it' };
      if (t.scan === 'failed') return { stage: 'need', note: 'Finished, but Silo could not be told to scan it' };
      // queued: Silo has it. skipped or unknown: nothing further will happen, so the journey ends here.
      return { stage: 'silo', note: '' };
  }
}

function batchItemStage(i: BatchItem, task: Transfer | undefined): { stage: Stage; note: string } | null {
  switch (i.state) {
    case 'skipped':
      return null;
    case 'queued':
    case 'searching':
    case 'sending':
      return { stage: 'find', note: i.note };
    case 'waiting':
      return { stage: i.suggestGb !== null || i.attempts >= NEEDS_HELP_AFTER ? 'need' : 'find', note: i.note };
    case 'failed':
      return { stage: 'need', note: i.note };
    case 'downloading':
    case 'done':
      // The task knows more than the batch: whether it is moving, and whether Silo has it.
      if (task) return taskStage(task);
      return i.state === 'done' ? { stage: 'silo', note: '' } : { stage: 'dl', note: '' };
  }
}

/** Every title in play, grouped, each with where its episodes or file are. */
export function buildJourney(tasks: readonly Transfer[], batches: readonly Batch[]): JourneyTitle[] {
  const byTask = new Map(tasks.map((t) => [t.id, t]));
  const titles = new Map<string, JourneyTitle>();
  const claimed = new Set<string>();

  const ensure = (key: string, init: Pick<JourneyTitle, 'kind' | 'tmdbId' | 'title' | 'year'>, at: string): JourneyTitle => {
    let t = titles.get(key);
    if (!t) {
      t = { key, ...init, items: [], counts: emptyCounts(), lead: 'silo', etaSeconds: null, batchIds: [], looseTaskIds: [], latest: at };
      titles.set(key, t);
    }
    if (at > t.latest) t.latest = at;
    return t;
  };
  const add = (t: JourneyTitle, item: JourneyItem) => {
    t.items.push(item);
    t.counts[item.stage]++;
    if (item.stage === 'dl' && item.etaSeconds !== null) t.etaSeconds = Math.max(t.etaSeconds ?? 0, item.etaSeconds);
  };

  for (const b of batches) {
    const t = ensure(`${b.kind}:${b.tmdbId}`, { kind: b.kind, tmdbId: b.tmdbId, title: b.title, year: b.year }, b.createdAt);
    let any = false;
    for (const i of b.items) {
      const task = i.taskId ? byTask.get(i.taskId) : undefined;
      const s = batchItemStage(i, task);
      if (!s) continue;
      any = true;
      if (task) claimed.add(task.id);
      add(t, {
        stage: s.stage,
        season: b.kind === 'movie' ? null : i.season,
        episode: b.kind === 'movie' ? null : i.episode,
        note: s.note,
        taskId: task?.id ?? null,
        progress: task?.progress ?? null,
        etaSeconds: task?.etaSeconds ?? null,
        suggestGb: i.suggestGb,
      });
      if (task && task.createdAt > t.latest) t.latest = task.createdAt;
    }
    // A batch whose every episode was skipped has nothing to show or control.
    if (any) t.batchIds.push(b.id);
  }

  for (const task of tasks) {
    if (claimed.has(task.id)) continue;
    const m = task.media;
    const key = m ? `${m.type}:${m.tmdbId}` : `file:${task.id}`;
    const t = ensure(
      key,
      m ? { kind: m.type, tmdbId: m.tmdbId, title: m.title, year: m.year } : { kind: 'file', tmdbId: null, title: task.name, year: null },
      task.createdAt,
    );
    const s = taskStage(task);
    t.looseTaskIds.push(task.id);
    add(t, {
      stage: s.stage,
      season: m?.type === 'tv' ? (m.season ?? null) : null,
      episode: m?.type === 'tv' ? (m.episode ?? null) : null,
      note: s.note,
      taskId: task.id,
      progress: task.progress,
      etaSeconds: task.etaSeconds,
      suggestGb: null,
    });
  }

  for (const t of titles.values()) {
    t.lead = ORDER.find((s) => t.counts[s] > 0) ?? 'silo';
    t.items.sort((a, b) => (a.season ?? -1) - (b.season ?? -1) || (a.episode ?? -1) - (b.episode ?? -1));
  }
  // Titles with nothing in them (a batch whose every episode was skipped) are not shown.
  return [...titles.values()].filter((t) => t.items.length > 0);
}

/** In-progress titles first by how much they need you, then newest. */
export function orderJourney(titles: readonly JourneyTitle[]): JourneyTitle[] {
  return [...titles].sort((a, b) => ORDER.indexOf(a.lead) - ORDER.indexOf(b.lead) || b.latest.localeCompare(a.latest));
}
