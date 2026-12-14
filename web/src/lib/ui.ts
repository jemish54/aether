import { useSyncExternalStore } from 'react';

/** Tiny global UI state: whether the transfers drawer is open. */
let open = false;
const listeners = new Set<() => void>();

export function setTransfersOpen(next: boolean | ((prev: boolean) => boolean)) {
  const value = typeof next === 'function' ? next(open) : next;
  if (value === open) return;
  open = value;
  listeners.forEach((l) => l());
}

/** Opens the drawer. The argument is accepted so older callers keep working: there is one list now. */
export function openTransfers(_tab?: string) {
  setTransfersOpen(true);
}

export function useTransfersOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}

/** True when a key press should be left to the focused control. */
export function isTyping(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return true;
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
}

/**
 * The home row the customize panel is pointing at, so the page can light it up.
 * `flash` rows pulse once (a row just added or moved) and clear themselves.
 */
let focusedRail: string | null = null;
const railListeners = new Set<() => void>();
const setRail = (id: string | null) => {
  if (id === focusedRail) return;
  focusedRail = id;
  railListeners.forEach((l) => l());
};

export const pointAtRail = (id: string | null) => setRail(id);

let flashTimer: ReturnType<typeof setTimeout> | undefined;
export function flashRail(id: string) {
  clearTimeout(flashTimer);
  setRail(id);
  flashTimer = setTimeout(() => setRail(null), 1800);
}

export function useRailPointed(id: string): boolean {
  return useSyncExternalStore(
    (l) => {
      railListeners.add(l);
      return () => railListeners.delete(l);
    },
    () => focusedRail === id,
  );
}

/** Brings a home row into view, below the sticky header. */
export function scrollToRail(id: string) {
  document.getElementById(`row-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
