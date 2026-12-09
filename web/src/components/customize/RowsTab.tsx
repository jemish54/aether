import { useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Eye, EyeOff, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import type { HomeRail } from '@aether/shared';
import { describeSource, useGenreNames } from '../../lib/home';
import { pointAtRail, scrollToRail } from '../../lib/ui';
import { PosterStrip, useSamples, useSeen } from './Posters';
import { TINT } from './tints';

interface Actions {
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
}

/** The rows, as tracks you drag into order. The page behind updates the moment you drop one. */
export function RowsTab({
  rails,
  onReorder,
  onAddRows,
  dragging,
  ...actions
}: {
  rails: HomeRail[];
  onReorder: (from: number, to: number) => void;
  onAddRows: () => void;
  /** Set while a drag is live, so Escape cancels the drag instead of closing the panel. */
  dragging: { current: boolean };
} & Actions) {
  const [active, setActive] = useState<string | null>(null);
  const genreName = useGenreNames();
  const sensors = useSensors(
    // A small distance keeps taps on the buttons from becoming drags.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Cleared a beat late: the Escape that cancels a drag must not also reach the panel.
  const endDrag = () => {
    setActive(null);
    setTimeout(() => (dragging.current = false), 60);
  };
  const onDragEnd = (e: DragEndEvent) => {
    endDrag();
    pointAtRail(null);
    const from = rails.findIndex((r) => r.id === e.active.id);
    const to = rails.findIndex((r) => r.id === e.over?.id);
    if (from >= 0 && to >= 0) onReorder(from, to);
  };
  const onDragStart = (e: DragStartEvent) => {
    dragging.current = true;
    setActive(String(e.active.id));
  };
  const dragged = rails.find((r) => r.id === active);

  if (rails.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <p className="text-base font-medium">Your home page is empty</p>
        <p className="max-w-[28ch] text-[13px] text-dim">Pick a few rows from the catalogue, or build one of your own.</p>
        <button type="button" onClick={onAddRows} className="mt-1 flex h-10 items-center gap-2 rounded-[10px] bg-ink px-4 font-semibold text-canvas hover:bg-white">
          <Plus size={16} aria-hidden="true" /> Add rows
        </button>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        endDrag();
        pointAtRail(null);
      }}
    >
      <SortableContext items={rails.map((r) => r.id)} strategy={verticalListSortingStrategy}>
        <ul className="flex flex-col gap-2 p-3">
          {rails.map((r) => (
            <Track key={r.id} rail={r} genreName={genreName} {...actions} />
          ))}
        </ul>
      </SortableContext>
      <DragOverlay dropAnimation={{ duration: 180 }}>
        {dragged ? <TrackBody rail={dragged} genreName={genreName} lifted {...actions} /> : null}
      </DragOverlay>
    </DndContext>
  );
}

type GenreName = ReturnType<typeof useGenreNames>;

function Track({ rail, genreName, ...actions }: { rail: HomeRail; genreName: GenreName } & Actions) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: rail.id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform ? { ...transform, x: 0 } : null), transition }}
      className={isDragging ? 'opacity-30' : ''}
    >
      <TrackBody
        rail={rail}
        genreName={genreName}
        handle={{ ref: setActivatorNodeRef, props: { ...attributes, ...listeners } }}
        {...actions}
      />
    </li>
  );
}

function TrackBody({
  rail,
  genreName,
  handle,
  lifted,
  onToggle,
  onEdit,
  onRemove,
}: {
  rail: HomeRail;
  genreName: GenreName;
  handle?: { ref: (el: HTMLElement | null) => void; props: Record<string, unknown> };
  lifted?: boolean;
} & Actions) {
  const [seenRef, seen] = useSeen<HTMLDivElement>();
  const { items, pending } = useSamples(rail.source, seen && !rail.hidden, 3);
  const tint = TINT.custom;
  const iconBtn = 'grid size-9 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-white/8 hover:text-ink';

  return (
    <div
      ref={seenRef}
      onPointerEnter={() => pointAtRail(rail.id)}
      onPointerLeave={() => pointAtRail(null)}
      onFocus={() => pointAtRail(rail.id)}
      onBlur={() => pointAtRail(null)}
      className={`group/track flex items-center gap-1 rounded-2xl bg-white/[0.035] p-1.5 pr-1 hairline transition-colors hover:bg-white/[0.06] ${lifted ? 'scale-[1.02] !bg-raised shadow-2xl shadow-black/60 ring-1 ring-accent/60' : ''}`}
    >
      <button
        type="button"
        ref={handle?.ref}
        {...handle?.props}
        aria-label={`Reorder ${rail.title}. Press space, then use the arrow keys.`}
        className="grid h-12 w-8 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted hover:text-ink active:cursor-grabbing"
      >
        <GripVertical size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => scrollToRail(rail.id)}
        disabled={rail.hidden}
        className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg py-0.5 text-left ${rail.hidden ? 'opacity-45' : ''}`}
      >
        <PosterStrip items={items} pending={pending} tint={tint} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium text-ink">{rail.title}</span>
          <span className="block truncate font-mono text-[11px] text-muted">
            {rail.hidden ? 'Hidden · ' : ''}
            {describeSource(rail.source, genreName)}
          </span>
        </span>
      </button>
      <button
        type="button"
        className={iconBtn}
        onClick={() => onToggle(rail.id)}
        aria-label={rail.hidden ? `Show ${rail.title}` : `Hide ${rail.title}`}
        aria-pressed={rail.hidden}
      >
        {rail.hidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </button>
      <button type="button" className={iconBtn} onClick={() => onEdit(rail.id)} aria-label={`Edit ${rail.title}`}>
        <Pencil size={15} aria-hidden="true" />
      </button>
      <button type="button" className={`${iconBtn} hover:!text-amber`} onClick={() => onRemove(rail.id)} aria-label={`Remove ${rail.title}`}>
        <Trash2 size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
