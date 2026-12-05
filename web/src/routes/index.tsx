import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/')({
  component: Discover,
});

function Discover() {
  return (
    <main className="mx-auto max-w-[1360px] px-4 py-8 sm:px-10">
      <section className="relative flex min-h-[420px] items-end overflow-hidden rounded-[20px] bg-surface hairline">
        <OrbitArt />
        <div className="relative flex max-w-xl flex-col gap-4 p-8 sm:p-12">
          <span className="font-mono text-xs uppercase tracking-[0.08em] text-accent">Aether</span>
          <h1 className="text-4xl leading-[1.02] font-semibold tracking-tight sm:text-[56px]">
            Find it. Pick it. It lands in Silo.
          </h1>
          <p className="text-[15px] leading-relaxed text-dim">
            Discovery rails, search and the stream inspector arrive in the next phases. The server, the shell and the
            design tokens are live.
          </p>
        </div>
      </section>
    </main>
  );
}

function OrbitArt() {
  return (
    <svg
      viewBox="0 0 800 420"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
      className="absolute inset-0 size-full"
    >
      <g fill="none" stroke="rgb(201 206 216 / 0.14)">
        <ellipse cx="610" cy="200" rx="330" ry="110" transform="rotate(-18 610 200)" />
        <ellipse cx="610" cy="200" rx="220" ry="72" transform="rotate(-18 610 200)" />
      </g>
      <ellipse
        cx="610"
        cy="200"
        rx="420"
        ry="140"
        transform="rotate(-18 610 200)"
        fill="none"
        stroke="rgb(124 131 255 / 0.35)"
      />
      <circle cx="610" cy="200" r="64" fill="#161924" stroke="rgb(201 206 216 / 0.35)" />
      <circle cx="905" cy="104" r="3" fill="#fff" />
      <circle cx="420" cy="70" r="1.2" fill="#C9CED8" />
      <circle cx="720" cy="360" r="1.4" fill="#C9CED8" />
    </svg>
  );
}
