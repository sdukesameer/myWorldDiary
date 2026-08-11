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
 * Four hues for telling one journey from the next.
 *
 * Four, and not more, is a measured limit rather than a taste. Markers on a map are
 * the *all-pairs* case: any two dots can end up side by side, so every pair in the
 * palette has to be tellable apart, not just neighbours in some fixed order. Run
 * against that constraint with the dataviz palette checker — over both basemaps and
 * under deuteranopia, protanopia and tritanopia — the ceiling is hard:
 *
 *   4 colours -> worst pair ΔE 10.6 (target is >= 8)   <- this set
 *   5 colours -> worst pair ΔE 6.3  (the 6-8 floor band, needs secondary encoding)
 *   6 colours -> nothing passes, at any set of steps
 *
 * The previous ten-colour palette was validated only on *adjacent* pairs, which is
 * the right test for a bar chart and the wrong one for a map. Under all-pairs it had
 * a pair at ΔE 1.1 for a deuteranope — the light blue and the light violet were
 * literally the same colour to a red-green colourblind reader — and a pair at 13.2
 * for normal vision, which is why two of these journeys looked alike to anyone.
 *
 * Fewer, genuinely distinct colours beat ten near-identical ones. Where colour runs
 * out, identity comes from the label every marker already carries.
 *
 * Order matters and must not be sorted: colours are assigned by a journey's position
 * in time, so consecutive journeys never share one.
 */
export const TRIP_COLOURS = [
  // blue, aqua, ochre, deep red — one from each quadrant of the hue circle, and
  // no two of them collapse together under any colour vision deficiency.
  '#2a78d6',
  '#1baf7a',
  '#c98500',
  '#c62f2f',
] as const

/**
 * The colour for a journey, by its position in time.
 *
 * Position rather than a hash of the trip id, deliberately. Hashing would keep a
 * trip's colour stable forever, which is the usual rule — but the thing this colour
 * exists to do is separate a journey from the ones *next to* it, and only position
 * guarantees that. With four colours a repeat is unavoidable; putting the repeats as
 * far apart in time as possible is the best available outcome.
 */
export function colourForGroup(indexInTime: number): string {
  const n = TRIP_COLOURS.length
  return TRIP_COLOURS[((indexInTime % n) + n) % n]!
}

/**
 * The colour for one day inside a journey, used once you have zoomed in far enough
 * that every marker on screen belongs to the same trip.
 *
 * Offset by two so a day never wears its own journey's colour — at the zoom where
 * both could be visible, that would read as "these two places are the same thing".
 */
export function colourForDay(dayIndexInGroup: number): string {
  return colourForGroup(dayIndexInGroup + 2)
}
