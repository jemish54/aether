import { useSyncExternalStore } from 'react';

export interface Toast {
  id: number;
  tone: 'ok' | 'error' | 'info';
  title: string;
  detail?: string;
  action?: { label: string; run: () => void };
  /** ms; 0 keeps it until replaced or dismissed. */
  duration: number;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(t: Omit<Toast, 'id' | 'duration'> & { duration?: number; id?: number }): number {
  const id = t.id ?? nextId++;
  const item: Toast = { duration: t.tone === 'error' ? 8000 : 5000, ...t, id };
  toasts = [...toasts.filter((x) => x.id !== id), item].slice(-4);
  emit();
  if (item.duration > 0) setTimeout(() => dismiss(id, item), item.duration);
  return id;
}

/** Removes a toast; with `only`, only if it has not been replaced since. */
export function dismiss(id: number, only?: Toast) {
  const before = toasts.length;
  toasts = toasts.filter((x) => x.id !== id || (only !== undefined && x !== only));
  if (toasts.length !== before) emit();
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
  );
}
