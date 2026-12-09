import { useEffect, useRef, useState } from 'react';
import { ListOrdered, RotateCcw, Sparkles, X } from 'lucide-react';
import type { HomeRail, RowPreset } from '@aether/shared';
import { newRailId, type useHomeEditor } from '../../lib/home';
import { pointAtRail, scrollToRail } from '../../lib/ui';
import { AddRowsTab } from './AddRowsTab';
import { RowEditor, type BuilderKind, type EditorResult } from './RowEditor';
import { RowsTab } from './RowsTab';

type Tab = 'rows' | 'add';
type View = { name: 'tabs' } | { name: 'build'; kind: BuilderKind } | { name: 'edit'; id: string };

const KIND_OF: Record<HomeRail['source']['kind'], BuilderKind> = {
  builtin: 'discover',
  discover: 'discover',
  search: 'search',
  'tmdb-list': 'tmdb-list',
  custom: 'custom',
};

/** Brings a freshly added row into view, but only where the panel is not covering the page. */
const revealRow = (id: string) => {
  if (window.matchMedia('(min-width: 1024px)').matches) setTimeout(() => scrollToRail(id), 160);
};

/**
 * The customize deck. On wide screens it floats beside the page, which stays live behind it;
 * on phones it is a sheet. Everything saves as you go: there is no Save button to forget.
 */
export function CustomizePanel({ editor, onClose }: { editor: ReturnType<typeof useHomeEditor>; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('rows');
  const [view, setView] = useState<View>({ name: 'tabs' });
  const panel = useRef<HTMLElement>(null);
  const dragging = useRef(false);
  const rails = editor.rails ?? [];

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    return () => pointAtRail(null);
  }, []);

  const back = () => setView({ name: 'tabs' });
  const close = () => {
    pointAtRail(null);
    onClose();
  };

  const addPreset = (preset: RowPreset) => {
    editor.add({ id: preset.id, title: preset.title, hidden: false, source: structuredClone(preset.source) });
    revealRow(preset.id);
  };

  const finishBuild = (kind: BuilderKind, result: EditorResult) => {
    if (!result.source) return;
    const id = newRailId();
    editor.add({ id, title: result.title, hidden: false, source: result.source });
    if (kind === 'custom') {
      // A new hand-picked row is empty: go straight to filling it.
      setView({ name: 'edit', id });
      return;
    }
    setTab('rows');
    setView({ name: 'tabs' });
    revealRow(id);
  };

  const editing = view.name === 'edit' ? rails.find((r) => r.id === view.id) : undefined;

  return (
    <>
      {/* On phones the sheet covers the page, so tapping outside it closes it. */}
      <div aria-hidden="true" onClick={close} className="fixed inset-0 z-30 animate-fade-in bg-black/55 sm:hidden" />
      <aside
        ref={panel}
        tabIndex={-1}
        role="complementary"
        aria-label="Customize home page"
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || dragging.current || e.defaultPrevented) return;
          if (view.name !== 'tabs') back();
          else close();
        }}
        className="glass fixed inset-x-0 bottom-0 z-40 flex max-h-[88dvh] min-h-[60dvh] animate-sheet-in flex-col overflow-hidden rounded-t-[28px] pb-[env(safe-area-inset-bottom)] outline-none sm:inset-x-auto sm:inset-y-3 sm:right-3 sm:max-h-none sm:min-h-0 sm:w-[452px] sm:animate-panel-in sm:rounded-[28px] sm:pb-0"
      >
        <header className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Sparkles size={16} className="text-accent-soft" aria-hidden="true" />
              Customize home
            </h2>
            <p className="text-xs text-muted">Drag to reorder. Every change saves as you go.</p>
          </div>
          <button type="button" onClick={close} aria-label="Close customize panel" className="grid size-9 place-items-center rounded-full bg-white/[0.06] text-silver hover:bg-white/12 hover:text-white">
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        {view.name === 'tabs' && (
          <div role="tablist" aria-label="Customize" className="mx-5 mb-2 grid grid-cols-2 gap-1 rounded-[14px] bg-black/30 p-1 hairline">
            {(
              [
                { id: 'rows', label: `Your rows`, count: rails.length, icon: ListOrdered },
                { id: 'add', label: 'Add rows', count: null, icon: Sparkles },
              ] as const
            ).map(({ id, label, count, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`tab-${id}`}
                aria-selected={tab === id}
                aria-controls={`panel-${id}`}
                onClick={() => setTab(id)}
                className={`flex h-9 items-center justify-center gap-2 rounded-[10px] text-[13px] transition-all ${tab === id ? 'bg-white/12 font-medium text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
              >
                <Icon size={14} aria-hidden="true" />
                {label}
                {count !== null && <span className="rounded-md bg-white/10 px-1.5 font-mono text-[11px] text-silver">{count}</span>}
              </button>
            ))}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
          {editor.rails === null ? (
            <p className="p-6 text-center text-[13px] text-muted">Loading your rows…</p>
          ) : view.name === 'build' ? (
            <RowEditor key={view.kind} kind={view.kind} onCancel={back} onSave={(r) => finishBuild(view.kind, r)} />
          ) : view.name === 'edit' ? (
            editing ? (
              <RowEditor
                key={editing.id}
                kind={KIND_OF[editing.source.kind]}
                rail={editing}
                onCancel={back}
                onSave={(r) => {
                  editor.update(editing.id, { title: r.title, ...(r.source ? { source: r.source } : {}) });
                  back();
                }}
              />
            ) : (
              <p className="p-6 text-center text-[13px] text-muted">That row is gone.</p>
            )
          ) : tab === 'rows' ? (
            <div role="tabpanel" id="panel-rows" aria-labelledby="tab-rows">
              <RowsTab
                rails={rails}
                dragging={dragging}
                onReorder={editor.reorder}
                onAddRows={() => setTab('add')}
                onToggle={(id) => editor.update(id, { hidden: !rails.find((r) => r.id === id)?.hidden })}
                onEdit={(id) => setView({ name: 'edit', id })}
                onRemove={editor.remove}
              />
            </div>
          ) : (
            <div role="tabpanel" id="panel-add" aria-labelledby="tab-add">
              <AddRowsTab
                has={(id) => rails.some((r) => r.id === id)}
                onAdd={addPreset}
                onRemove={editor.remove}
                onBuild={(kind) => setView({ name: 'build', kind })}
              />
            </div>
          )}
        </div>

        {view.name === 'tabs' && (
          <footer className="flex items-center justify-between gap-3 border-t border-hairline px-5 py-3">
            <button
              type="button"
              onClick={editor.reset}
              className="flex h-9 items-center gap-2 rounded-lg px-2 text-[13px] text-muted hover:text-ink"
              title="Back to the four starting rows. Undo is offered."
            >
              <RotateCcw size={14} aria-hidden="true" /> Reset to default
            </button>
            <button type="button" onClick={close} className="h-10 rounded-[10px] bg-ink px-5 font-semibold text-canvas hover:bg-white">
              Done
            </button>
          </footer>
        )}
      </aside>
    </>
  );
}
