/** Decorative orbit lines: the brand motif behind heroes and empty states. */
export function OrbitArt({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 800 420" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" className={`absolute inset-0 size-full ${className}`}>
      <g fill="none" stroke="rgb(201 206 216 / 0.14)">
        <ellipse cx="610" cy="200" rx="330" ry="110" transform="rotate(-18 610 200)" />
        <ellipse cx="610" cy="200" rx="220" ry="72" transform="rotate(-18 610 200)" />
      </g>
      <ellipse cx="610" cy="200" rx="420" ry="140" transform="rotate(-18 610 200)" fill="none" stroke="rgb(124 131 255 / 0.35)" />
      <circle cx="610" cy="200" r="64" fill="#161924" stroke="rgb(201 206 216 / 0.35)" />
      <circle cx="905" cy="104" r="3" fill="#fff" />
      <circle cx="420" cy="70" r="1.2" fill="#C9CED8" />
      <circle cx="720" cy="360" r="1.4" fill="#C9CED8" />
      <circle cx="300" cy="330" r="1" fill="#8A8F9C" />
    </svg>
  );
}
