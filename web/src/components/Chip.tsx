import type { ReactNode } from 'react';

type Variant = 'outline' | 'mint' | 'accent' | 'amber' | 'muted' | 'solid';

const VARIANTS: Record<Variant, string> = {
  outline: 'border border-white/12 text-silver',
  mint: 'bg-mint/12 text-mint',
  accent: 'bg-accent text-canvas font-medium',
  amber: 'bg-amber/12 text-amber',
  muted: 'bg-white/6 text-silver',
  solid: 'bg-canvas/72 text-ink backdrop-blur-sm',
};

export function Chip({ children, variant = 'outline', className = '', title }: {
  children: ReactNode;
  variant?: Variant;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 font-mono text-[11px] leading-5 ${VARIANTS[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
