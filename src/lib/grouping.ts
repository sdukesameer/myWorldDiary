import type { AtlasVisit } from '@shared/types'

/**
 * Trips, inferred from the gaps between entries.
 *
 * A trip is not a thing you record; it is a thing that is obvious in hindsight.
 * Twenty-three entries between 23 February and 8 March 2024 are one journey, and
 * nobody wants to tag them as such one at a time — so the shape is read out of the
 * dates instead. A gap longer than `gapDays` starts a new group.
 *
 * Twenty days is the default because it is comfortably longer than any single trip
 * and comfortably shorter than the interval between them. On a real diary of 127
 * entries spanning 2007–2026 it produced eleven groups that each corresponded to
 * an actual journey.
 *
 * An explicitly assigned trip always wins: this only fills in for entries that
 * have none.
 */
export const DEFAULT_GAP_DAYS = 20

const DAY_MS = 86_400_000

export interface VisitGroup {
  /** `trip:<id>` for a real trip, `auto:<n>` for an inferred one. */
  key: string
  tripId: string | null
  visitIds: string[]
  firstOn: string
  lastOn: string
}

/**
 * Groups visits into journeys.
 *
 * Visits already assigned to a trip are grouped by that trip regardless of dates —
 * you may deliberately have filed two separate weeks under "Rajasthan". Everything
 * else is split on date gaps.
 */
export function groupVisits(
  visits: AtlasVisit[],
  gapDays = DEFAULT_GAP_DAYS,
): VisitGroup[] {
  const byTrip = new Map<string, VisitGroup>()
  const loose: AtlasVisit[] = []

  for (const visit of visits) {
    if (!visit.tripId) {
      loose.push(visit)
      continue
    }
    const existing = byTrip.get(visit.tripId)
    if (existing) {
      existing.visitIds.push(visit.id)
      if (visit.visitedOn < existing.firstOn) existing.firstOn = visit.visitedOn
      if (visit.visitedOn > existing.lastOn) existing.lastOn = visit.visitedOn
    } else {
      byTrip.set(visit.tripId, {
        key: `trip:${visit.tripId}`,
        tripId: visit.tripId,
        visitIds: [visit.id],
        firstOn: visit.visitedOn,
        lastOn: visit.visitedOn,
      })
    }
  }

  const ordered = [...loose].sort((a, b) => a.visitedOn.localeCompare(b.visitedOn))
  const auto: VisitGroup[] = []
  let current: VisitGroup | null = null
  let previousOn: string | null = null

  for (const visit of ordered) {
    const apart =
      previousOn === null
        ? Infinity
        : (Date.parse(`${visit.visitedOn}T00:00:00Z`) -
            Date.parse(`${previousOn}T00:00:00Z`)) /
          DAY_MS

    if (!current || apart > gapDays) {
      current = {
        key: `auto:${auto.length}`,
        tripId: null,
        visitIds: [],
        firstOn: visit.visitedOn,
        lastOn: visit.visitedOn,
      }
      auto.push(current)
    }

    current.visitIds.push(visit.id)
    current.lastOn = visit.visitedOn
    previousOn = visit.visitedOn
  }

  return [...byTrip.values(), ...auto].sort((a, b) => a.firstOn.localeCompare(b.firstOn))
}

/**
 * Ten hues for telling one journey from the next.
 *
 * Generated in OKLCH at alternating lightness and validated with the dataviz
 * palette checker against both basemaps: every colour sits inside the usable
 * lightness band for the light *and* dark maps, clears the chroma floor, and no
 * two adjacent entries collapse under any form of colour blindness — the worst
 * adjacent pair is ΔE 8.9 under protanopia. The alternating lightness is what
 * achieves that: a red/green pair is indistinguishable by hue to a deuteranope but
 * never by lightness.
 *
 * Order matters and must not be sorted. Colours are assigned by a group's position
 * in time, so consecutive journeys are always far apart in the sequence.
 */
export const TRIP_COLOURS = [
  '#a5364d',
  '#2cac6b',
  '#714ba8',
  '#bc8900',
  '#0070a3',
  '#db687a',
  '#007a3d',
  '#a07bdd',
  '#895800',
  '#00a1d7',
] as const

/**
 * A colour per group.
 *
 * Past ten journeys the palette repeats rather than generating new hues: ten
 * validated colours that stay distinguishable beat an unbounded set that does not.
 * The repeat is offset by five so a journey never shares a colour with the one
 * immediately before or after it, which is the only adjacency anyone reads on a map.
 */
export function colourForGroup(indexInTime: number): string {
  const cycle = Math.floor(indexInTime / TRIP_COLOURS.length)
  const offset = (indexInTime + cycle * 5) % TRIP_COLOURS.length
  return TRIP_COLOURS[offset]!
}

/**
 * A colour per day within a journey, for when you have zoomed in far enough that
 * the whole map is one trip and "which day was this" becomes the useful question.
 *
 * Keyed on the day's position within its own group, so day one of every trip is
 * the same colour — that consistency is what makes it readable across trips.
 */
export function colourForDay(dayIndexInGroup: number): string {
  return colourForGroup(dayIndexInGroup + 3)
}
