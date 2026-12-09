import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ListPlus, Plus } from 'lucide-react';
import type { MediaType } from '@aether/shared';
import { homeQuery } from '../lib/api';
import { customRails, inList, useListItems } from '../lib/home';
import { inputClass } from './Field';

/** "Add to list" on a title page: tick the hand-made lists it belongs in, or start a new one. */
export function AddToList({ type, tmdbId }: { type: MediaType; tmdbId: number }) {
  const { data } = useQuery(homeQuery);
  const items = useListItems();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!data) return null;
  const lists = customRails(data.rails);
  const memberOf = lists.filter((r) => inList(r, type, tmdbId)).length;
  const busy = items.add.isPending || items.remove.isPending || items.create.isPending;

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        className="flex h-9 items-center gap-2 rounded-[10px] bg-surface px-3 text-[13px] font-medium text-silver hairline hover:border-white/16 hover:text-white"
      >
        {memberOf > 0 ? <Check size={14} className="text-mint" aria-hidden="true" /> : <ListPlus size={14} aria-hidden="true" />}
        {memberOf > 0 ? `In ${memberOf} ${memberOf === 1 ? 'list' : 'lists'}` : 'Add to list'}
      </button>
      {open && (
        <div
          role="group"
          aria-label="Add to list"
          className="absolute left-0 z-30 mt-2 flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-2xl bg-raised p-2 shadow-2xl shadow-black/50 hairline"
        >
          {lists.length === 0 && <p className="px-2 py-1.5 text-[13px] text-muted">No lists yet. Make your first one below.</p>}
          <ul className="flex max-h-56 flex-col overflow-y-auto">
            {lists.map((r) => {
              const on = inList(r, type, tmdbId);
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    disabled={busy}
                    onClick={() => (on ? items.remove : items.add).mutate({ listId: r.id, type, tmdbId })}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] hover:bg-white/6 disabled:opacity-60"
                  >
                    <span className={`grid size-5 shrink-0 place-items-center rounded-md ${on ? 'bg-accent text-canvas' : 'hairline'}`}>
                      {on && <Check size={13} strokeWidth={3} aria-hidden="true" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{r.title}</span>
                    <span className="font-mono text-xs text-muted">{r.source.items.length}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <form
            className="flex gap-2 border-t border-hairline p-1 pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              const title = name.trim();
              if (!title) return;
              items.create.mutate({ title, first: { type, tmdbId } }, { onSuccess: () => setName('') });
            }}
          >
            <input
              aria-label="New list name"
              className={`${inputClass} h-9 font-sans`}
              value={name}
              maxLength={80}
              placeholder="New list"
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="submit"
              disabled={busy || !name.trim()}
              aria-label="Create list and add this title"
              className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-ink text-canvas hover:bg-white disabled:opacity-40"
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
