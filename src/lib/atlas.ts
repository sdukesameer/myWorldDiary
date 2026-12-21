import type {
  AtlasPayload,
  AtlasPin,
  AtlasPlace,
  AtlasTrip,
  AtlasVisit,
  AtlasWish,
} from '@shared/types'
import { visitedCities } from './cityGroups'
import type { CityGroup } from './cityGroups'
import { bowedArc, centroid, haversineKm, splitAntimeridian } from './geo'
import { colourForDay, colourForGroup, groupVisits } from './grouping'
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
  pins: GeoJSON.FeatureCollection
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

  /**
   * Distance travelled, counted per journey rather than in one unbroken chain.
   *
   * Chaining every consecutive visit assumes you flew from the end of one trip
   * straight to the start of the next. You did not — you went home in between,
   * and the leg home is real distance the old sum threw away while inventing a
   * Dubai-to-Jaipur flight that never happened.
   *
   * So each inferred journey is measured as home → first stop → … → last stop →
   * home. Without a home to measure from there is nothing better than the chain,
   * so that is the fallback.
   */
  const groups = groupVisits(payload.visits)
  const home = pickHome(payload.pins, payload.places, visitsByPlace)

  let totalKm = 0
  if (home && groups.length) {
    for (const group of groups) {
      const stops = group.visitIds
        .map((id) => visitsById.get(id))
        .filter((v): v is AtlasVisit => Boolean(v))
        .sort((a, b) => a.visitedOn.localeCompare(b.visitedOn))
        .map((v) => placesById.get(v.placeId))
        .filter((p): p is AtlasPlace => Boolean(p))
      if (!stops.length) continue

      let previous = { lng: home.lng, lat: home.lat }
      for (const stop of stops) {
        const at = { lng: stop.lng, lat: stop.lat }
        totalKm += haversineKm(previous, at)
        previous = at
      }
      totalKm += haversineKm(previous, { lng: home.lng, lat: home.lat })
    }
  } else {
    for (let i = 1; i < chronological.length; i++) {
      const from = chronological[i - 1]!.place
      const to = chronological[i]!.place
      if (from.id === to.id) continue
      totalKm += haversineKm({ lng: from.lng, lat: from.lat }, { lng: to.lng, lat: to.lat })
    }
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
  /** Distinct journey colours among this bucket's visits. */
  journeyColours: Set<string>
}

function aggregate(
  index: AtlasIndex,
  keyOf: (place: AtlasPlace) => string | null,
  nameOf: (place: AtlasPlace) => string,
  colours?: Map<string, VisitColour>,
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
        journeyColours: new Set<string>(),
      }
      buckets.set(key, bucket)
    }

    bucket.points.push({ lng: place.lng, lat: place.lat })
    bucket.visitCount += visits.length
    bucket.placeCount += 1
    bucket.firstAt = Math.min(bucket.firstAt, ...times)
    bucket.lastAt = Math.max(bucket.lastAt, ...times)
    if (!bucket.photoUrl && place.photoUrl) bucket.photoUrl = place.photoUrl

    // Every journey that touched this bucket. One of them means the bucket can
    // wear that journey's colour; more than one means it honestly cannot.
    if (colours) {
      for (const visit of visits) {
        const colour = colours.get(visit.id)?.colour
        if (colour) bucket.journeyColours.add(colour)
      }
    }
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

export interface IndexFilter {
  /** Keep only visits carrying this tag. */
  tag?: string | null
  /** Keep only visits in this calendar year. null is every year. */
  year?: number | null
  /** Keep only visits to these places. */
  placeIds?: ReadonlySet<string> | null
  /** Drop these visit ids — used to hide an entry pending an undoable delete. */
  hideVisitIds?: ReadonlySet<string>
}

/**
 * Narrows an index.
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
export function filterIndex(index: AtlasIndex, filter: IndexFilter): AtlasIndex {
  const { tag, year, placeIds, hideVisitIds } = filter
  if (!tag && !year && !placeIds && !hideVisitIds?.size) return index

  // A year filter narrows the *index*, not the rendered layers. That matters:
  // filtering the layers by a timestamp range would keep a place whose first visit
  // was 2018 and whose last was 2026 on screen for 2019, because the aggregate dot
  // only carries first and last. Rebuilding from the year's visits means the dots,
  // the arcs, the counts and the passport all describe that year exactly.
  const yearPrefix = year ? String(year) : null

  const visits = index.payload.visits.filter(
    (v) =>
      (!tag || v.tags.includes(tag)) &&
      (!yearPrefix || v.visitedOn.startsWith(yearPrefix)) &&
      (!placeIds || placeIds.has(v.placeId)) &&
      !hideVisitIds?.has(v.id),
  )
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

/**
 * Where you keep coming back to — the city with the most visits.
 *
 * Used as the origin for "4,142 km from home". Inferred rather than configured
 * because asking someone to nominate a home city is a settings screen nobody
 * fills in, and the answer is already in the data. Its coordinate is the centroid
 * of the places you visited there, not the city's official centre.
 */
export interface HomeCity {
  name: string
  countryCode: string | null
  visits: number
  lng: number
  lat: number
}

export function homeCity(index: AtlasIndex): HomeCity | null {
  return pickHome(index.payload.pins, index.payload.places, index.visitsByPlace)
}

/**
 * The origin for every distance in the app.
 *
 * A pin you explicitly marked as home always wins. Inference is only a fallback
 * for a diary that has not set one — it is a good guess, but "the city with the
 * most entries" is not the same claim as "where I live", and if you have told us
 * we should not be guessing.
 */
function pickHome(
  pins: AtlasPin[],
  places: AtlasPlace[],
  visitsByPlace: Map<string, AtlasVisit[]>,
): HomeCity | null {
  const declared = pins.find((p) => p.isHome)
  if (declared) {
    return {
      name: declared.label,
      countryCode: declared.countryCode,
      visits: 0,
      lng: declared.lng,
      lat: declared.lat,
    }
  }
  return inferHome(places, visitsByPlace)
}

/**
 * The same inference, in the form `buildIndex` can call.
 *
 * Split out because the total-distance calculation needs a home *while* the index
 * is still being built, so it cannot take a finished `AtlasIndex`.
 */
function inferHome(
  places: AtlasPlace[],
  visitsByPlace: Map<string, AtlasVisit[]>,
): HomeCity | null {
  const buckets = new Map<
    string,
    { name: string; countryCode: string | null; visits: number; points: LngLat[] }
  >()

  for (const place of places) {
    if (!place.cityName) continue
    const visits = visitsByPlace.get(place.id)?.length ?? 0
    if (!visits) continue

    const key = `${place.countryCode ?? '??'}:${place.cityName}`
    const bucket = buckets.get(key)
    if (bucket) {
      bucket.visits += visits
      bucket.points.push({ lng: place.lng, lat: place.lat })
    } else {
      buckets.set(key, {
        name: place.cityName,
        countryCode: place.countryCode,
        visits,
        points: [{ lng: place.lng, lat: place.lat }],
      })
    }
  }

  // Two cities tied on visits is a coin flip, so the name breaks it — that keeps
  // "home" stable across reloads instead of flickering between them.
  const best = [...buckets.values()].sort(
    (a, b) => b.visits - a.visits || a.name.localeCompare(b.name),
  )[0]
  if (!best) return null

  const centre = centroid(best.points)
  return {
    name: best.name,
    countryCode: best.countryCode,
    visits: best.visits,
    lng: centre.lng,
    lat: centre.lat,
  }
}

/**
 * Wishlist places within `radiusKm` of a coordinate.
 *
 * The point of this is the small jolt of "you were 12 km from Petra" — which only
 * lands if the radius is tight enough that it was genuinely within reach. Beyond a
 * few hundred kilometres it stops being a near miss and becomes trivia.
 */
export function wishesNear(
  index: AtlasIndex,
  at: LngLat,
  radiusKm = 250,
): { placeId: string; wishId: string; name: string; km: number }[] {
  const out: { placeId: string; wishId: string; name: string; km: number }[] = []

  for (const wish of index.payload.wishes) {
    const place = index.placesById.get(wish.placeId)
    if (!place) continue
    const km = haversineKm(at, { lng: place.lng, lat: place.lat })
    if (km > radiusKm) continue
    out.push({ placeId: place.id, wishId: wish.id, name: place.name, km })
  }

  return out.sort((a, b) => a.km - b.km)
}

/** The journey colour and the within-journey day colour, per visit. */
export interface VisitColour {
  colour: string
  dayColour: string
}

/**
 * Which colour every visit belongs to.
 *
 * A trip's own colour wins if the visit is in one; otherwise the inferred
 * 20-day journey supplies it. `dayColour` separates the individual days inside
 * that journey, which is what you want once you have zoomed into a single city.
 *
 * Shared by the place markers and the journey lines so a dot and the leg that
 * arrives at it can never disagree about which trip they belong to.
 */
export function visitColours(index: AtlasIndex): Map<string, VisitColour> {
  const out = new Map<string, VisitColour>()
  const groups = groupVisits(index.payload.visits)

  groups.forEach((group, groupIndex) => {
    const days = [
      ...new Set(
        group.visitIds
          .map((id) => index.visitsById.get(id)?.visitedOn)
          .filter((d): d is string => Boolean(d)),
      ),
    ].sort()

    for (const id of group.visitIds) {
      const visit = index.visitsById.get(id)
      const on = visit?.visitedOn
      const dayIndex = on ? Math.max(days.indexOf(on), 0) : 0
      // Always from the journey's position in time, never from the trip row's own
      // `color`. Those were stamped when the trip was created, from an older palette
      // that had pairs a colourblind reader could not separate; honouring them would
      // mean a diary's markers were only as distinguishable as the day each trip
      // happened to be made. The palette is the guarantee, so the palette decides.
      out.set(id, {
        colour: colourForGroup(groupIndex),
        dayColour: colourForDay(dayIndex),
      })
    }
  })

  return out
}

/** The three kinds of dot: see the zoom tiers in layers.ts. */
export type GlobeTier = 'countries' | 'cities' | 'spots'

/**
 * `cityOf` should come from the whole diary when `index` is a filtered view of it,
 * so that filtering never moves a place into a different city.
 *
 * `arcsBetween` joins the lines to that tier's dots. When only cities are drawn, a
 * line has to end at a city rather than at a place that is not on the map.
 */
export function buildGeo(
  index: AtlasIndex,
  cityOf: Map<string, CityGroup> = visitedCities(index),
  arcsBetween: GlobeTier = 'spots',
): AtlasGeo {
  const colours = visitColours(index)

  // --- Tier 3: the exact places, shown from zoom 10 up ---------------------
  const spots: GeoJSON.Feature[] = []
  for (const place of index.payload.places) {
    const visits = index.visitsByPlace.get(place.id) ?? []
    if (!visits.length) continue

    const sorted = [...visits].sort((a, b) => a.visitedOn.localeCompare(b.visitedOn))
    const latest = sorted[sorted.length - 1]!
    const times = sorted.map((v) => toUnix(v.visitedOn))

    // A place you have been to twice belongs to two journeys. The marker takes
    // the most recent one, matching the date on its own label — so the dot and
    // the text under it always describe the same visit.
    const colour = colours.get(latest.id)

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
        color: colour?.colour ?? null,
        dayColor: colour?.dayColour ?? null,
      }),
    )
  }

  // --- Tier 2: cities, zoom 4-10 ------------------------------------------
  const cities = aggregate(
    index,
    (p) => cityOf.get(p.id)?.key ?? null,
    (p) => cityOf.get(p.id)?.name ?? p.name,
    colours,
  ).map((b) => {
    const c = centroid(b.points)
    // A city you visited on one journey wears that journey's colour, so the trip
    // is legible while zoomed out among its cities and not only once you are
    // close enough to see individual places. A city you have returned to on three
    // separate trips keeps the neutral blue: there is no single true colour for
    // it, and picking one would claim something the data does not say.
    const single = b.journeyColours.size === 1 ? [...b.journeyColours][0]! : null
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
      color: single,
      journeyCount: b.journeyColours.size,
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

  let anchorOf: ((place: AtlasPlace) => ArcAnchor | null) | undefined
  if (arcsBetween !== 'spots') {
    const dots = arcsBetween === 'cities' ? cities : countries
    const byId = new Map(
      dots.map((f) => {
        const [lng, lat] = f.geometry.coordinates as [number, number]
        const id = String(f.properties!.id)
        return [id, { id, name: String(f.properties!.name), lng, lat }]
      }),
    )
    anchorOf = (p) =>
      byId.get(arcsBetween === 'cities' ? `city:${cityOf.get(p.id)?.key}` : `country:${p.countryCode}`) ?? null
  }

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
    arcs: buildArcs(index, anchorOf),
    wishes: { type: 'FeatureCollection', features: wishes },
    // Your own named places. Not a tier and not filtered by the timeline: home is
    // where home is, whatever year you are looking at.
    pins: {
      type: 'FeatureCollection',
      features: index.payload.pins.map((pin) =>
        feature(pin.lng, pin.lat, {
          tier: 'pin',
          id: pin.id,
          name: pin.label,
          icon: pin.icon,
          isHome: pin.isHome,
        }),
      ),
    },
  }
}

/**
 * The "roadway": one arc per consecutive pair of visits, in date order.
 *
 * `at` carries the arrival timestamp so the timeline scrubber can reveal arcs
 * with a MapLibre filter expression rather than by rebuilding the source.
 */
/**
 * The shortest hop still worth a line, in kilometres.
 *
 * This used to be 1 km, on the theory that a walk across a city was visual noise.
 * It is not — on a real diary that rule silently dropped thirteen legs, including
 * Chandni Chowk to the Red Fort (899 m) and Hawa Mahal to Jantar Mantar (254 m),
 * which are exactly the hops you want to see when you have zoomed into a city to
 * look at a single day. At globe zoom they are sub-pixel and cost nothing.
 *
 * 20 m only skips two records of what is effectively the same doorway.
 */
const MIN_ARC_KM = 0.02

/** The dot a line starts or ends at. */
interface ArcAnchor extends LngLat {
  id: string
  name: string
}

export function buildArcs(
  index: AtlasIndex,
  anchorOf: (place: AtlasPlace) => ArcAnchor | null = (place) => place,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = []
  const hops = index.chronological.flatMap((visit) => {
    const anchor = anchorOf(visit.place)
    return anchor ? [{ ...visit, anchor }] : []
  })

  for (let i = 1; i < hops.length; i++) {
    const from = hops[i - 1]!
    const to = hops[i]!
    if (from.anchor.id === to.anchor.id) continue

    const a = { lng: from.anchor.lng, lat: from.anchor.lat }
    const b = { lng: to.anchor.lng, lat: to.anchor.lat }
    const km = haversineKm(a, b)
    if (km < MIN_ARC_KM) continue

    // Longer flights get more segments. The floor is 24 rather than a handful
    // because these arcs are curved — too few segments and the bow shows its
    // corners on a short hop that is nonetheless drawn large when zoomed in.
    const segments = Math.max(24, Math.min(112, Math.round(km / 100)))

    for (const line of splitAntimeridian(bowedArc(a, b, segments))) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: {
          // Every line is one colour. Colouring the *lines* per trip turned the
          // globe into a bowl of wool at any zoom where more than two journeys
          // overlapped; the markers carry the colour instead, where a trip reads
          // as a constellation of same-coloured dots and the lines stay quiet.
          id: `${from.id}->${to.id}`,
          fromId: from.place.id,
          toId: to.place.id,
          // Both ends by name, so tapping a line can offer you somewhere to go
          // without a second lookup.
          fromName: from.anchor.name,
          toName: to.anchor.name,
          // And both ends by coordinate. These have to travel with the arc rather
          // than be read back off its geometry: MapLibre serves a GeoJSON source as
          // tiles, so `querySourceFeatures` hands back a line *clipped to the tile*
          // — and the first vertex of that is wherever the line crossed into the
          // tile, not where the journey started. That put the origin ring out in
          // the middle of the sea.
          fromLng: a.lng,
          fromLat: a.lat,
          toLng: b.lng,
          toLat: b.lat,
          at: toUnix(to.visitedOn),
          km: Math.round(km),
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

/** South-west and north-east corners of a set of places. */
export function boundsOf(points: LngLat[]): [[number, number], [number, number]] {
  // Longitudes are measured from the first point, so a group that straddles the
  // antimeridian (Fiji) gives a small box rather than one right round the world.
  const origin = points[0]?.lng ?? 0
  const lngs = points.map((p) => origin + ((((p.lng - origin + 180) % 360) + 360) % 360) - 180)
  const lats = points.map((p) => p.lat)
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ]
}
