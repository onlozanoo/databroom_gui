/** Geometric broom (DESIGN_GUIDE section 2, sketch). Colors follow the brand tokens of the active theme. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" aria-hidden="true" focusable="false">
      <rect width="44" height="44" rx="10" fill="var(--brand)" />
      <g stroke="var(--on-brand)" strokeWidth="3.5" strokeLinecap="round" fill="none">
        <path d="M30 9 21 22" />
        <path d="M15 22 28 28" />
        <path d="M14 26 10 34M20 28 17 36M26 31 24 37" />
      </g>
    </svg>
  );
}
