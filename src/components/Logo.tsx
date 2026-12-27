/**
 * The mark: a globe with one journey arcing over it, in one flat colour.
 * scripts/generate-icons.mjs draws the same shapes for the home-screen icon.
 */
export function LogoMark({ size = 36, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="4.75 2.2 32 32"
      width={size}
      height={size}
      className={`text-accent ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="20" cy="21" r="10.5" />
      <ellipse cx="20" cy="21" rx="4.6" ry="10.5" strokeWidth="1.4" strokeOpacity="0.6" />
      <path d="M9.5 21h21" strokeWidth="1.4" strokeOpacity="0.6" />
      <path d="M6.5 13.5C12 3 28 2 33.5 10.5" strokeLinecap="round" strokeDasharray="2.2 3.4" />
      <circle cx="33.5" cy="10.5" r="2.4" fill="currentColor" stroke="none" />
    </svg>
  )
}
