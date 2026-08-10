import type { AtlasTrip } from '@shared/types'
import type { AtlasIndex, VisitWithPlace } from '@/lib/atlas'
import { haversineKm } from '@/lib/geo'

export interface TripStats {
  trip: AtlasTrip
  visits: VisitWithPlace[]
  /** Distinct places, which is not the same as visits — you can return to one. */
  placeCount: number
  countries: string[]
  /**
   * Days away, inclusive of both ends.
   *
   * Taken from the entries rather than the trip's own start/end dates, because
   * those are optional and frequently left as whatever the first entry seeded
   * them with. `null` when the trip's entries are not precise enough to count
   * days at all — a trip of "1998" entries spans a year, not a fortnight.
   */
  days: number | null
  /** Ground covered between consecutive places on the trip. */
  km: number
  firstOn: string
  lastOn: string
}

const DAY_MS = 86_400_000

/**
 * Per-trip totals.
 *
 * Derived rather than stored: a visit can be moved between trips at any time, and
 * a cached total would then be wrong with nothing to indicate it.
 */
export function tripStats(index: AtlasIndex): TripStats[] {
  const out: TripStats[] = []

  for (const [tripId, visits] of index.visitsByTrip) {
    if (!tripId) continue
    const trip = index.tripsById.get(tripId)
    if (!trip || !visits.length) continue

    // visitsByTrip is already in date order, so first and last are the ends.
    const first = visits[0]!
    const last = visits[visits.length - 1]!

    let km = 0
    for (let i = 1; i < visits.length; i++) {
      const a = visits[i - 1]!.place
      const b = visits[i]!.place
      if (a.id === b.id) continue
      km += haversineKm({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat })
    }

    // Only meaningful if both ends were recorded to the day.
    const bothExact = first.precision === 'day' && last.precision === 'day'
    const end = last.endedOn ?? last.visitedOn
    const days = bothExact
      ? Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${first.visitedOn}T00:00:00Z`)) / DAY_MS) + 1
      : null

    const countries = [
      ...new Set(visits.map((v) => v.place.countryCode).filter((c): c is string => Boolean(c))),
    ]

    out.push({
      trip,
      visits,
      placeCount: new Set(visits.map((v) => v.place.id)).size,
      countries,
      days: days !== null && days > 0 ? days : null,
      km,
      firstOn: first.visitedOn,
      lastOn: end,
    })
  }

  // Most recent trip first — the one you are most likely to be looking for.
  return out.sort((a, b) => b.firstOn.localeCompare(a.firstOn))
}
