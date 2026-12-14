import type { QueryClient } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, createRootRouteWithContext, redirect, useRouterState } from '@tanstack/react-router';
import { MonitorDown } from 'lucide-react';
import { LogoMark } from '../components/Logo';
import { SearchBox } from '../components/SearchBox';
import { Toaster } from '../components/Toaster';
import { TransfersButton, TransfersDrawer } from '../components/Transfers';
import { healthQuery, settingsQuery } from '../lib/api';
import { promptInstall, usePwaState } from '../lib/pwa';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // First run: everything leads to the setup wizard until it is finished or skipped.
  beforeLoad: async ({ context, location }) => {
    if (location.pathname === '/welcome') return;
    const settings = await context.queryClient.ensureQueryData(settingsQuery).catch(() => null);
    if (settings && !settings.setupComplete) throw redirect({ to: '/welcome', search: { step: 'welcome' } });
  },
  component: RootLayout,
  notFoundComponent: () => (
    <main className="mx-auto max-w-[1360px] px-4 py-24 text-center sm:px-10">
      <p className="font-mono text-xs uppercase tracking-widest text-muted">404</p>
      <h1 className="mt-3 text-2xl font-semibold">This page drifted out of orbit</h1>
      <Link to="/" className="mt-6 inline-block text-silver hover:text-white">
        Back to Discover →
      </Link>
    </main>
  ),
});

const navLink =
  'rounded-lg px-3 py-1.5 text-muted transition-colors hover:text-ink data-[status=active]:bg-white/6 data-[status=active]:font-medium data-[status=active]:text-ink';

function RootLayout() {
  const onboarding = useRouterState({ select: (s) => s.location.pathname === '/welcome' });
  if (onboarding) {
    return (
      <>
        <Outlet />
        <Toaster />
      </>
    );
  }
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-hairline bg-canvas/80 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-10 sm:py-3.5">
          <Link to="/" className="flex items-center gap-2.5 text-ink">
            <LogoMark />
            <span className="text-base font-semibold tracking-tight">Aether</span>
          </Link>
          <nav className="flex gap-1" aria-label="Main">
            <Link to="/" className={navLink} activeOptions={{ exact: true }}>
              Discover
            </Link>
            <Link to="/cleaner" className={navLink}>
              Cleaner
            </Link>
            <Link to="/settings" className={navLink}>
              Settings
            </Link>
          </nav>
          <div className="order-last flex w-full sm:order-none sm:w-auto sm:flex-[1_1_320px]">
            <SearchBox />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <ServerStatus />
            <InstallButton />
            <TransfersButton />
          </div>
        </div>
      </header>
      <Outlet />
      <footer className="mx-auto max-w-[1360px] px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-10">
        <p className="border-t border-hairline pt-6 text-xs text-muted">
          Metadata and images from{' '}
          <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" className="text-dim hover:text-ink">
            TMDB
          </a>
          . This product uses the TMDB API but is not endorsed or certified by TMDB.
        </p>
      </footer>
      <TransfersDrawer />
      <Toaster />
    </div>
  );
}

function InstallButton() {
  const { canInstall } = usePwaState();
  if (!canInstall) return null;
  return (
    <button
      type="button"
      onClick={() => void promptInstall()}
      aria-label="Install Aether app"
      title="Install Aether"
      className="flex h-9 items-center gap-1.5 rounded-[10px] bg-surface px-2.5 text-[13px] font-medium text-accent-soft hairline hover:border-white/16 hover:text-white sm:px-3"
    >
      <MonitorDown size={15} aria-hidden="true" />
      <span className="hidden sm:inline">Install</span>
    </button>
  );
}

function ServerStatus() {
  const { data, isError } = useQuery(healthQuery);
  const ok = !!data && !isError;
  return (
    <span className="hidden items-center gap-2 rounded-full sm:flex px-2.5 py-1.5 font-mono text-xs text-muted hairline">
      <span className={`size-1.5 rounded-full ${ok ? 'bg-mint' : 'bg-amber'}`} aria-hidden="true" />
      {ok ? `Aether ${data.version}` : isError ? 'Server unreachable' : 'Connecting…'}
    </span>
  );
}
