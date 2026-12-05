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
