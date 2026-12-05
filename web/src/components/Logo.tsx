/** Aether mark: a body cut by an inclined orbit, with one star point. */
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="7.5" stroke="var(--color-silver)" strokeWidth="1.6" />
      <ellipse
        cx="16"
        cy="16"
        rx="14"
        ry="5"
        transform="rotate(-24 16 16)"
        stroke="var(--color-accent)"
        strokeWidth="1.6"
      />
      <circle cx="27.2" cy="10.6" r="1.8" fill="#fff" />
    </svg>
  );
}
