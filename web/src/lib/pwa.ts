import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaState {
  installed: boolean;
  canInstall: boolean;
  secureContext: boolean;
  isIos: boolean;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true;
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

let snapshot: PwaState = {
  installed: isStandalone(),
  canInstall: false,
  secureContext: typeof window !== 'undefined' ? window.isSecureContext : true,
  isIos: detectIos(),
};

function emit() {
  snapshot = {
    installed: isStandalone(),
    canInstall: deferredPrompt !== null && !isStandalone(),
    secureContext: typeof window !== 'undefined' ? window.isSecureContext : true,
    isIos: detectIos(),
  };
  for (const fn of listeners) fn();
}

/** Registers the production service worker and listens for browser installability events. */
export function initPwa(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Non-HTTPS LAN origins lack a secure context; fail silently so the web UI keeps working.
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    emit();
  });

  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', emit);
  emit();
}

/** Triggers the browser's native PWA install prompt when available. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const evt = deferredPrompt;
  deferredPrompt = null;
  emit();
  await evt.prompt();
  const { outcome } = await evt.userChoice;
  emit();
  return outcome;
}

export function usePwaState(): PwaState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => snapshot,
    () => snapshot,
  );
}
