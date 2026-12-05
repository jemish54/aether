import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/settings')({
  component: Settings,
});

function Settings() {
  return (
    <main className="mx-auto max-w-[1360px] px-4 py-8 sm:px-10">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-2 text-muted">Connections, media roots and provider repositories arrive in P2 and P7.</p>
    </main>
  );
}
