export type Detent = 'peek' | 'half' | 'full'

/** Fraction of the sheet's own height that is pushed below the fold. */
export const OFFSET: Record<Detent, number> = { full: 0, half: 0.44, peek: 0.7 }
const ORDER: Detent[] = ['peek', 'half', 'full']

/**
 * Where the sheet stops when let go, or null to close it. `at` is the fraction
 * pushed below the fold and `velocity` is px per ms, downwards.
 */
export function landing(from: Detent, at: number, velocity: number): Detent | null {
  const i = ORDER.indexOf(from)
  // A decisive flick beats proximity: otherwise a fast swipe down from "full"
  // would snap to "half" just because it stopped near the middle.
  if (velocity > 0.7) return ORDER[i - 1] ?? null
  if (velocity < -0.7) return ORDER[Math.min(i + 1, ORDER.length - 1)]!
  if (at > OFFSET.peek + 0.14) return null
  return ORDER.reduce((best, d) => (Math.abs(OFFSET[d] - at) < Math.abs(OFFSET[best] - at) ? d : best))
}
