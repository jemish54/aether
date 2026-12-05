import type { MediaType } from '@aether/shared';

/** Stream inspector slot; the live inspector lands in the next phase. */
export function StreamPanel({ heading }: { type: MediaType; tmdbId: number; heading: string; season?: number; episode?: number }) {
  return (
    <section
      aria-label="Stream inspector"
      className="flex min-h-[320px] min-w-0 flex-[999_1_560px] flex-col overflow-hidden rounded-2xl bg-surface hairline"
    >
      <div className="border-b border-hairline px-5 pt-[18px] pb-3.5">
        <h2 className="text-lg font-semibold tracking-tight">{heading}</h2>
      </div>
    </section>
  );
}
