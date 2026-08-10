import type { AtlasPayload, AtlasPlace, AtlasTrip, AtlasVisit, AtlasWish } from '@shared/types'
import { bowedArc, centroid, haversineKm, splitAntimeridian } from './geo'
import type { LngLat } from './geo'

/**
 * Turns the raw API payload into the indexes and GeoJSON the globe renders.
 *
 * Country and city bubbles are *derived* here rather than stored as rows: each
 * one sits at the centroid of the places you actually visited, so the dot for
 * India lands on your real footprint rather than on the geographic centre of
 * the country.
 */

export interface VisitWithPlace extends AtlasVisit {
  place: AtlasPlace
}

export interface AtlasIndex {
  payload: AtlasPayload
  placesById: Map<string, AtlasPlace>
  tripsById: Map<string, AtlasTrip>
  visitsById: Map<string, AtlasVisit>
  visitsByPlace: Map<string, AtlasVisit[]>
  /** placeId -> wish, so a panel can tell whether a place is already wished for. */
  wishByPlace: Map<string, AtlasWish>
  /** Chronological, oldest first — the order the journey arcs follow. */
  chronological: VisitWithPlace[]
  /** tripId -> its visits in date order. Ungrouped visits are under ''. */
  visitsByTrip: Map<string, VisitWithPlace[]>
  years: number[]
  totalKm: number
}

export interface AtlasGeo {
  spots: GeoJSON.FeatureCollection
  cities: GeoJSON.FeatureCollection
  countries: GeoJSON.FeatureCollection
  arcs: GeoJSON.FeatureCollection
  wishes: GeoJSON.FeatureCollection
}

const DAY = 86_400

export function toUnix(isoDate: string): number {
  const t = Date.parse(`${isoDate}T12:00:00Z`)
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Formats a date to the precision that was actually recorded.
 *
 * A childhood entry stored as 'year' must read "1998", not "01/01/1998" — the
 * latter states a day you never claimed.
 */
export function formatVisitDate(visitedOn: string, precision: AtlasVisit['precision']): string {
  const [y, m, d] = visitedOn.split('-')
  if (!y) return visitedOn
  if (precision === 'year') return y
  if (precision === 'month') return `${MONTHS[Number(m) - 1] ?? m} ${y}`
  return `${d}/${m}/${y}`
}

export function formatVisitRange(visit: AtlasVisit): string {
  const start = formatVisitDate(visit.visitedOn, visit.precision)
  if (!visit.endedOn || visit.endedOn === visit.visitedOn) return start
  return `${start} – ${formatVisitDate(visit.endedOn, visit.precision)}`
}

export function buildIndex(payload: AtlasPayload): AtlasIndex {
  const placesById = new Map(payload.places.map((p) => [p.id, p]))
  const tripsById = new Map(payload.trips.map((t) => [t.id, t]))
  const visitsById = new Map(payload.visits.map((v) => [v.id, v]))

  const visitsByPlace = new Map<string, AtlasVisit[]>()
  for (const visit of payload.visits) {
    const list = visitsByPlace.get(visit.placeId)
    if (list) list.push(visit)
    else visitsByPlace.set(visit.placeId, [visit])
  }

  const chronological: VisitWithPlace[] = payload.visits
    .map((v) => {
      const place = placesById.get(v.placeId)
      return place ? { ...v, place } : null
    })
    .filter((v): v is VisitWithPlace => v !== null)
    .sort((a, b) => a.visitedOn.localeCompare(b.visitedOn))

  // Ten places on one Delhi trip should read as one journey, not ten rows, so the
  // grouping is built once here rather than re-derived by every view that wants
  // it. '' collects everything not assigned to a trip.
  const visitsByTrip = new Map<string, VisitWithPlace[]>()
  for (const visit of chronological) {
    const key = visit.tripId ?? ''
    const list = visitsByTrip.get(key)
    if (list) list.push(visit)
    else visitsByTrip.set(key, [visit])
  }

  const wishByPlace = new Map(payload.wishes.map((w) => [w.placeId, w]))

  const years = [...new Set(chronological.map((v) => Number(v.visitedOn.slice(0, 4))))].sort(
    (a, b) => a - b,
  )

  let totalKm = 0
  for (let i = 1; i < chronological.length; i++) {
    const from = chronological[i - 1]!.place
    const to = chronological[i]!.place
    if (from.id === to.id) continue
    totalKm += haversineKm({ lng: from.lng, lat: from.lat }, { lng: to.lng, lat: to.lat })
  }

  return {
    payload,
    placesById,
    tripsById,
    visitsById,
    visitsByPlace,
    wishByPlace,
    chronological,
    visitsByTrip,
    years,
    totalKm,
  }
}

interface Aggregate {
  key: string
  name: string
  countryCode: string | null
  countryName: string | null
  points: LngLat[]
  visitCount: number
  placeCount: number
  firstAt: number
  lastAt: number
  photoUrl: string | null
}

function aggregate(
  index: AtlasIndex,
  keyOf: (place: AtlasPlace) => string | null,
  nameOf: (place: AtlasPlace) => string,
): Aggregate[] {
  const buckets = new Map<string, Aggregate>()

  for (const place of index.payload.places) {
    const key = keyOf(place)
    if (!key) continue

    const visits = index.visitsByPlace.get(place.id) ?? []
    if (!visits.length) continue

    const times = visits.map((v) => toUnix(v.visitedOn))
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = {
        key,
        name: nameOf(place),
        countryCode: place.countryCode,
        countryName: place.countryName,
        points: [],
        visitCount: 0,
        placeCount: 0,
        firstAt: Number.POSITIVE_INFINITY,
        lastAt: 0,
        photoUrl: null,
      }
      buckets.set(key, bucket)
    }

    bucket.points.push({ lng: place.lng, lat: place.lat })
    bucket.visitCount += visits.length
    bucket.placeCount += 1
    bucket.firstAt = Math.min(bucket.firstAt, ...times)
    bucket.lastAt = Math.max(bucket.lastAt, ...times)
    if (!bucket.photoUrl && place.photoUrl) bucket.photoUrl = place.photoUrl
  }

  return [...buckets.values()]
}

function feature(
  lng: number,
  lat: number,
  properties: Record<string, unknown>,
): GeoJSON.Feature<GeoJSON.Point> {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties }
}

/**
 * Narrows an index to the visits carrying a given tag.
 *
 * A whole new index rather than a filter passed down to the renderer: every tier
 * aggregate, every arc and every total is derived from `visits`, so filtering at
 * the source means the country bubbles, the journey lines and the distances all
 * describe the filtered set automatically. Filtering later would have meant
 * teaching each of them about tags separately.
 *
 * Wishes are left alone. They have no tags and no dates, and hiding somewhere you
 * intend to go because it does not match a tag about where you have been would be
 * the wrong answer.
 */
export function filterIndexByTag(index: AtlasIndex, tag: string | null): AtlasIndex {
  if (!tag) return index

  const visits = index.payload.visits.filter((v) => v.tags.includes(tag))
  if (visits.length === index.payload.visits.length) return index

  // Only the places those visits point at, so no empty dot is left behind.
  const keep = new Set(visits.map((v) => v.placeId))
  for (const wish of index.payload.wishes) keep.add(wish.placeId)

  return buildIndex({
    ...index.payload,
    visits,
    places: index.payload.places.filter((p) => keep.has(p.id)),
  })
}

export function buildGeo(index: AtlasIndex): AtlasGeo {
  // --- Tier 3: the exact places, shown from zoom 10 up ---------------------
  const spots: GeoJSON.Feature[] = []
  for (const place of index.payload.places) {
    const visits = index.visitsByPlace.get(place.id) ?? []
    if (!visits.length) continue

    const sorted = [...visits].sort((a, b) => a.visitedOn.localeCompare(b.visitedOn))
    const latest = sorted[sorted.length - 1]!
    const times = sorted.map((v) => toUnix(v.visitedOn))

    spots.push(
      feature(place.lng, place.lat, {
        tier: 'spot',
        id: place.id,
        name: place.name,
        sublabel: formatVisitDate(latest.visitedOn, latest.precision),
        city: place.cityName,
        country: place.countryName,
        countryCode: place.countryCode,
        visitCount: visits.length,
        firstAt: Math.min(...times),
        lastAt: Math.max(...times),
        hasPhoto: Boolean(place.photoUrl),
      }),
    )
  }

  // --- Tier 2: cities, zoom 4-10 ------------------------------------------
  const cities = aggregate(
    index,
    (p) => (p.cityName ? `${p.countryCode ?? '??'}:${p.cityName}` : null),
    (p) => p.cityName ?? p.name,
  ).map((b) => {
    const c = centroid(b.points)
    return feature(c.lng, c.lat, {
      tier: 'city',
      id: `city:${b.key}`,
      name: b.name,
      sublabel: b.placeCount === 1 ? '1 place' : `${b.placeCount} places`,
      countryCode: b.countryCode,
      country: b.countryName,
      visitCount: b.visitCount,
      placeCount: b.placeCount,
      firstAt: b.firstAt,
      lastAt: b.lastAt,
    })
  })

  // --- Tier 1: countries, the view you land on ----------------------------
  const countries = aggregate(
    index,
    (p) => p.countryCode ?? null,
    (p) => p.countryName ?? p.countryCode ?? 'Unknown',
  ).map((b) => {
    const c = centroid(b.points)
    return feature(c.lng, c.lat, {
      tier: 'country',
      id: `country:${b.key}`,
      name: b.name,
      sublabel: b.visitCount === 1 ? '1 visit' : `${b.visitCount} visits`,
      countryCode: b.countryCode,
      country: b.countryName,
      visitCount: b.visitCount,
      placeCount: b.placeCount,
      firstAt: b.firstAt,
      lastAt: b.lastAt,
    })
  })

  // --- Wishlist: shown at every zoom, in its own colour --------------------
  const wishes: GeoJSON.Feature[] = []
  for (const wish of index.payload.wishes) {
    const place = index.placesById.get(wish.placeId)
    if (!place) continue
    wishes.push(
      feature(place.lng, place.lat, {
        tier: 'wish',
        id: wish.id,
        placeId: place.id,
        name: place.name,
        city: place.cityName,
        country: place.countryName,
        countryCode: place.countryCode,
        note: wish.note,
      }),
    )
  }

  return {
    spots: { type: 'FeatureCollection', features: spots },
    cities: { type: 'FeatureCollection', features: cities },
    countries: { type: 'FeatureCollection', features: countries },
    arcs: buildArcs(index),
    wishes: { type: 'FeatureCollection', features: wishes },
  }
}

/**
 * The "roadway": one arc per consecutive pair of visits, in date order.
 *
 * `at` carries the arrival timestamp so the timeline scrubber can reveal arcs
 * with a MapLibre filter expression rather than by rebuilding the source.
 */
export function buildArcs(index: AtlasIndex): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = []
  const hops = index.chronological

  for (let i = 1; i < hops.length; i++) {
    const from = hops[i - 1]!
    const to = hops[i]!
    if (from.place.id === to.place.id) continue

    const a = { lng: from.place.lng, lat: from.place.lat }
    const b = { lng: to.place.lng, lat: to.place.lat }
    const km = haversineKm(a, b)
    // Sub-kilometre hops within one city would just be visual noise.
    if (km < 1) continue

    const trip = to.tripId ? index.tripsById.get(to.tripId) : undefined
    // Longer flights get more segments. The floor is 24 rather than a handful
    // because these arcs are curved — too few segments and the bow shows its
    // corners on a short hop that is nonetheless drawn large when zoomed in.
    const segments = Math.max(24, Math.min(112, Math.round(km / 100)))

    for (const line of splitAntimeridian(bowedArc(a, b, segments))) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: {
          id: `${from.id}->${to.id}`,
          fromId: from.place.id,
          toId: to.place.id,
          at: toUnix(to.visitedOn),
          km: Math.round(km),
          color: trip?.color ?? '#0270c4',
          tripId: to.tripId,
        },
      })
    }
  }

  return { type: 'FeatureCollection', features }
}

/** Inclusive unix-second bounds for a year, used by the timeline scrubber. */
export function yearBounds(year: number): [number, number] {
  return [Date.UTC(year, 0, 1) / 1000, Date.UTC(year, 11, 31) / 1000 + DAY - 1]
}
