import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, ChevronDown, Film, HardDrive, Tv } from 'lucide-react';
import { STAGES, STAGE_WORDS, type Batch, type JourneyItem, type JourneyTitle, type Stage, type Transfer } from '@aether/shared';
import { send } from '../lib/api';
import { useBatchActions } from '../lib/batch';
import { duration, episodeCode } from '../lib/format';
import { toast } from '../lib/toast';
import { setTransfersOpen } from '../lib/ui';
import { BatchCard } from './BatchCards';
import { TransferRow } from './TransferRow';

/** One colour per stage, used for the rail, the cells and the tile badge. */
const FILL: Record<Stage, string> = { find: 'bg-violet', dl: 'bg-accent', land: 'bg-amber', silo: 'bg-mint', need: 'bg-rose' };
const TEXT: Record<Stage, string> = { find: 'text-violet', dl: 'text-accent-soft', land: 'text-amber', silo: 'text-mint', need: 'text-rose' };
const RAIL_ORDER: Stage[] = ['silo', 'land', 'dl', 'find', 'need'];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A title with no poster in hand: its initials on a tile whose colour comes from its name. */
function Tile({ title, kind, lead }: { title: string; kind: JourneyTitle['kind']; lead: Stage }) {
  let h = 0;
  for (const c of title) h = (h * 31 + c.charCodeAt(0)) % 360;
  const initials = title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  const Icon = kind === 'movie' ? Film : kind === 'tv' ? Tv : HardDrive;
  return (
    <div className="relative size-11 shrink-0 rounded-lg" style={{ background: `linear-gradient(135deg, hsl(${h} 45% 34%), hsl(${(h + 40) % 360} 40% 22%))` }} aria-hidden="true">
      <span className="grid size-full place-items-center text-sm font-semibold text-white/85">{initials || <Icon size={16} />}</span>
      <span className={`absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full ring-2 ring-surface ${FILL[lead]}`}>
        {lead === 'silo' && <Check size={9} strokeWidth={3.5} className="text-canvas" />}
      </span>
    </div>
  );
}

/** The one line under a title: where things stand, in words. */
function summary(t: JourneyTitle): string {
  const total = t.items.length;
  if (t.kind === 'tv' && total > 1) {
    const parts = [`${t.counts.silo} of ${total} in Silo`];
    if (t.counts.dl) parts.push(`${t.counts.dl} downloading`);
    if (t.counts.land) parts.push(`${t.counts.land} landing`);
    if (t.counts.find) parts.push(`${t.counts.find} finding`);
    if (t.counts.need) parts.push(`${t.counts.need} need you`);
    return parts.join(' · ');
  }
  const only = t.items[0]!;
  const bits: string[] = [STAGE_WORDS[only.stage]];
  if (only.stage === 'dl' && only.progress !== null) bits.push(`${Math.round(only.progress * 100)}%`);
  if (only.stage === 'dl' && only.etaSeconds !== null) bits.push(`${duration(only.etaSeconds)} left`);
  if (only.stage !== 'silo' && only.note && only.stage !== 'dl') bits.push(only.note);
  return bits.join(' · ');
}

/** A segment per stage, as wide as its share of the episodes. */
function Rail({ t }: { t: JourneyTitle }) {
  const total = t.items.length;
  return (
    <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-white/8" role="img" aria-label={summary(t)}>
      {RAIL_ORDER.filter((s) => t.counts[s] > 0).map((s) => (
        <span key={s} className={`${FILL[s]} ${s === 'find' ? 'opacity-70' : ''}`} style={{ width: `${(t.counts[s] / total) * 100}%` }} />
      ))}
    </div>
  );
}

/** Four steps for a single file: Finding, Downloading, Landing, In Silo. A problem marks the step it stopped at. */
function Stepper({ item }: { item: JourneyItem }) {
  const at = item.stage === 'need' ? (item.taskId ? 1 : 0) : STAGES.indexOf(item.stage);
  return (
    <div className="flex flex-col gap-1.5">
      <ol className="grid grid-cols-4 gap-1" aria-label="Steps">
        {STAGES.map((s, n) => {
          const reached = n <= at;
          const here = n === at;
          return (
            <li key={s} className="flex flex-col gap-1">
              <span className={`h-1 rounded-full ${reached ? (here && item.stage === 'need' ? FILL.need : FILL[s]) : 'bg-white/8'} ${here && item.stage === 'find' ? 'animate-pulse' : ''}`} />
              <span className={`text-[10px] ${here ? (item.stage === 'need' ? TEXT.need : TEXT[s]) : reached ? 'text-dim' : 'text-muted'}`}>{STAGE_WORDS[s]}</span>
            </li>
          );
        })}
      </ol>
      {item.stage === 'dl' && item.progress !== null && (
        <div className="h-1 overflow-hidden rounded-full bg-white/8" role="progressbar" aria-valuenow={Math.round(item.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Download progress">
          <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${item.progress * 100}%` }} />
        </div>
      )}
    </div>
  );
}

function Cells({ t }: { t: JourneyTitle }) {
  const seasons = [...new Set(t.items.map((i) => i.season))];
  return (
    <div className="flex flex-col gap-1.5">
      {seasons.map((s) => (
        <div key={s ?? 'x'} className="flex items-center gap-2">
          <span className="w-8 shrink-0 font-mono text-[10px] text-muted">{s === null ? '' : s === 0 ? 'SP' : `S${String(s).padStart(2, '0')}`}</span>
          <div className="flex flex-1 flex-wrap gap-[3px]">
            {t.items
              .filter((i) => i.season === s)
              .map((i) => (
                <span
                  key={`${i.season}-${i.episode}`}
                  title={`${i.season !== null && i.episode !== null ? `${episodeCode(i.season, i.episode)} · ` : ''}${STAGE_WORDS[i.stage]}${i.note ? ` · ${i.note}` : ''}`}
                  className={`h-3 w-3 rounded-[3px] ${FILL[i.stage]} ${i.stage === 'find' ? 'opacity-70' : ''}`}
                />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Who is doing the work right now, so "waiting" is never a mystery. */
function Owners({ t }: { t: JourneyTitle }) {
  const chips: Array<[string, string]> = [];
  if (t.counts.find) chips.push([`Aether finding ${t.counts.find}`, TEXT.find]);
  if (t.counts.dl) chips.push([`Gopeed downloading ${t.counts.dl}`, TEXT.dl]);
  if (t.counts.land) chips.push([`Silo scanning ${t.counts.land}`, TEXT.land]);
  if (t.counts.silo) chips.push([`In Silo ${t.counts.silo}`, TEXT.silo]);
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map(([label, cls]) => (
        <span key={label} className={`rounded-md bg-white/6 px-2 py-0.5 font-mono text-[11px] ${cls}`}>
          {label}
        </span>
      ))}
    </div>
  );
}

/** One title, from asked-for to in Silo. Needs-you cards open themselves, with the reason and what to do. */
export function TitleCard({ t, tasks, batches }: { t: JourneyTitle; tasks: Map<string, Transfer>; batches: Map<string, Batch> }) {
  const [open, setOpen] = useState(t.lead === 'need');
  const multi = t.kind === 'tv' && t.items.length > 1;
  const mine = t.batchIds.map((id) => batches.get(id)).filter((b): b is Batch => !!b);
  const hands = t.looseTaskIds.map((id) => tasks.get(id)).filter((x): x is Transfer => !!x);
  // Gopeed tasks that belong to a batch: shown while there is something to see or do.
  const live = t.items
    .filter((i) => i.taskId && (i.stage === 'dl' || i.stage === 'land' || i.stage === 'need'))
    .map((i) => tasks.get(i.taskId!))
    .filter((x): x is Transfer => !!x && !t.looseTaskIds.includes(x.id));

  return (
    <li className={`flex flex-col gap-3 rounded-xl p-3.5 hairline ${t.lead === 'need' ? 'bg-rose/5' : 'bg-sunken'}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-start gap-3 text-left">
        <Tile title={t.title} kind={t.kind} lead={t.lead} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {t.title}
            {t.year && <span className="text-muted"> ({t.year})</span>}
          </p>
          <p className={`text-xs ${t.lead === 'need' ? TEXT.need : 'text-muted'}`}>{summary(t)}</p>
        </div>
        <span className="flex shrink-0 items-center gap-2 pt-0.5 text-muted">
          {t.etaSeconds !== null && multi && <span className="font-mono text-[11px]">{duration(t.etaSeconds)}</span>}
          <ChevronDown size={16} className={open ? 'rotate-180' : ''} aria-hidden="true" />
        </span>
      </button>

      {multi ? <Rail t={t} /> : <Stepper item={t.items[0]!} />}

      {open && (
        <div className="flex flex-col gap-3">
          {multi && <Cells t={t} />}
          <Owners t={t} />
          {mine.map((b) => (
            <BatchCard key={b.id} batch={b} bare />
          ))}
          {(hands.length > 0 || live.length > 0) && (
            <ul className="flex flex-col gap-2">
              {[...hands, ...live.slice(0, 8)].map((x) => (
                <TransferRow key={x.id} t={x} />
              ))}
              {live.length > 8 && <li className="text-xs text-muted">and {live.length - 8} more in Gopeed</li>}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** A title that made it: one quiet line. */
function DoneLine({ t, tasks, batches }: { t: JourneyTitle; tasks: Map<string, Transfer>; batches: Map<string, Batch> }) {
  const qc = useQueryClient();
  const { remove } = useBatchActions();
  const [busy, setBusy] = useState(false);
  const mine = t.batchIds.map((id) => batches.get(id)).filter((b): b is Batch => !!b);
  // A batch that is still running may be about to add more: only a finished one can be dropped.
  const removable = mine.every((b) => b.status === 'done' || b.status === 'cancelled');

  async function drop() {
    setBusy(true);
    try {
      const ids = t.items.map((i) => i.taskId).filter((x): x is string => !!x && tasks.has(x));
      await Promise.all(ids.map((id) => send('POST', `/transfers/${encodeURIComponent(id)}/remove`)));
      await Promise.all(mine.map((b) => remove.mutateAsync(b.id)));
      await qc.invalidateQueries({ queryKey: ['transfers'] });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not remove it from the list', detail: err instanceof Error ? err.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px]">
      <Check size={14} strokeWidth={3} className="shrink-0 text-mint" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        {t.title}
        {t.year && <span className="text-muted"> ({t.year})</span>}
        <span className="text-muted">{t.kind === 'tv' && t.items.length > 1 ? ` · ${plural(t.items.length, 'episode')}` : ''}</span>
      </span>
      {removable && (
        <button type="button" disabled={busy} onClick={() => void drop()} title="Remove from this list. The files stay where they are." className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-white/6 hover:text-ink disabled:opacity-40">
          {busy ? 'Removing…' : 'Remove from list'}
        </button>
      )}
    </li>
  );
}

const SHOWN_FINISHED = 5;

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-2 px-1 text-[11px] font-medium tracking-wider text-muted uppercase">
        {title} <span className="font-mono opacity-70">{count}</span>
      </h3>
      {children}
    </section>
  );
}

/** Everything in play, in the order a person wants it: what needs help, what is moving, what finished. */
export function JourneyList({ titles, tasks, batches }: { titles: JourneyTitle[]; tasks: Transfer[]; batches: Batch[] }) {
  const [all, setAll] = useState(false);
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const batchMap = new Map(batches.map((b) => [b.id, b]));
  const need = titles.filter((t) => t.lead === 'need');
  const moving = titles.filter((t) => t.lead !== 'need' && t.lead !== 'silo');
  const finished = titles.filter((t) => t.lead === 'silo');
  const shown = all ? finished : finished.slice(0, SHOWN_FINISHED);

  return (
    <div className="flex flex-col gap-5">
      {need.length > 0 && (
        <Section title="Needs you" count={need.length}>
          <ul className="flex flex-col gap-2">
            {need.map((t) => (
              <TitleCard key={t.key} t={t} tasks={taskMap} batches={batchMap} />
            ))}
          </ul>
        </Section>
      )}
      {moving.length > 0 && (
        <Section title="In progress" count={moving.length}>
          <ul className="flex flex-col gap-2">
            {moving.map((t) => (
              <TitleCard key={t.key} t={t} tasks={taskMap} batches={batchMap} />
            ))}
          </ul>
        </Section>
      )}
      {finished.length > 0 && (
        <Section title="Just finished" count={finished.length}>
          <ul className="flex flex-col">
            {shown.map((t) => (
              <DoneLine key={t.key} t={t} tasks={taskMap} batches={batchMap} />
            ))}
          </ul>
          {finished.length > SHOWN_FINISHED && (
            <button type="button" onClick={() => setAll((a) => !a)} className="self-start rounded-md px-2 py-1 text-xs font-medium text-accent-soft hover:text-white">
              {all ? 'Show fewer' : `Show all ${finished.length}`}
            </button>
          )}
        </Section>
      )}
      <Link to="/cleaner" onClick={() => setTransfersOpen(false)} className="rounded-lg px-1 py-1 text-xs text-muted hover:text-ink">
        Library history and freeing up space →
      </Link>
    </div>
  );
}
