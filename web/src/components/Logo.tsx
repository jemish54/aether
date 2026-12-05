/** Aether mark rendered from the generated app icon. */
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <img
      src="/favicon.png"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className="shrink-0 rounded-lg object-cover"
    />
  );
}
