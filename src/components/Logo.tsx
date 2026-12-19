import { useId } from 'react'

/**
 * The mark: a globe with one journey arcing over it, in the brand aurora.
 * Drawn inline so it needs no request and takes the gradient at any size.
 */
export function LogoMark({ size = 36, className = '' }: { size?: number; className?: string }) {
  const id = 'mwd' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--color-brand-1)" />
          <stop offset="0.55" stopColor="var(--color-brand-2)" />
          <stop offset="1" stopColor="var(--color-brand-3)" />
        </linearGradient>
        <radialGradient id={`${id}-s`} cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#fff" stopOpacity="0.35" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill={`url(#${id}-g)`} />
      <rect width="40" height="40" rx="12" fill={`url(#${id}-s)`} />
      <circle cx="20" cy="21" r="10.5" fill="none" stroke="#fff" strokeOpacity="0.9" strokeWidth="1.8" />
      <ellipse cx="20" cy="21" rx="4.6" ry="10.5" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.4" />
      <path d="M9.5 21h21" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.4" />
      <path d="M7 15.5C12 6.5 27 5 33 12.5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="2.6 2.6" />
      <circle cx="33" cy="12.5" r="2.4" fill="#fff" />
    </svg>
  )
}

export default function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={compact ? 30 : 36} />
      {!compact && (
        <span className="font-display text-[1.15rem] leading-none font-semibold tracking-tight">
          World <span className="text-gradient">Diary</span>
        </span>
      )}
    </span>
  )
}
