import type { AtlasPlace } from '@shared/types'
import type { AtlasIndex } from './atlas'
import { haversineKm } from './geo'
import type { LngLat } from './geo'
import { HUB_ROWS } from './hubs.data'

/**
 * Rolls places up into the city or destination you would say you had been to.
 *
 * `cityName` comes from OpenStreetMap and is whatever administrative unit happens
 * to contain the point: a ward of Mumbai, a mandal outside Hyderabad, a district
 * of Dubai in Arabic. Good enough for an address, useless as a list of cities. So
 * the grouping uses coordinates instead, against a bundled list of real cities.
 */
export interface CityGroup {
  key: string
  name: string
  countryCode: string | null
  /** Whether it is on the city or destination list, or only named after a place. */
  known: boolean
}

interface Hub extends LngLat {
  name: string
  cc: string
}

/**
 * This close to a city's centre, you were in that city. The same distance within
 * which scripts/generate-hubs.mjs drops a smaller city for a bigger one, so that
 * a dropped one (Sharjah, beside Dubai) always lands in the one that replaced it.
 */
const CORE_KM = 40
/** This close, you were around it, provided you were also in it. */
const REACH_KM = 100
/** Places near no city on the list gather around each other instead. */
const LOOSE_KM = 50

/**
 * Destinations people name instead of a city: too small for the city list, or a
 * whole region. These win over any city within their radius.
 */
const DESTINATIONS: (Hub & { km: number })[] = [
  { name: 'Goa', cc: 'IN', lat: 15.35, lng: 74.0, km: 55 },
  { name: 'Digha', cc: 'IN', lat: 21.63, lng: 87.51, km: 30 },
  { name: 'Rajgir', cc: 'IN', lat: 25.03, lng: 85.42, km: 20 },
  { name: 'Puri', cc: 'IN', lat: 19.81, lng: 85.83, km: 20 },
  { name: 'Rishikesh', cc: 'IN', lat: 30.09, lng: 78.27, km: 15 },
  { name: 'Darjeeling', cc: 'IN', lat: 27.04, lng: 88.26, km: 20 },
  { name: 'Bali', cc: 'ID', lat: -8.45, lng: 115.15, km: 75 },
  { name: 'Phuket', cc: 'TH', lat: 7.95, lng: 98.34, km: 30 },
]

const HUBS = new Map<string, Hub[]>()
for (const row of HUB_ROWS.split('\n')) {
  const [cc, name, lat, lng] = row.split('|') as [string, string, string, string]
  const hub = { cc, name, lat: Number(lat), lng: Number(lng) }
  const list = HUBS.get(cc)
  if (list) list.push(hub)
  else HUBS.set(cc, [hub])
}

function nearest<T extends LngLat>(at: LngLat, options: T[], within: (option: T) => number): T | null {
  let best: T | null = null
  let bestKm = Infinity
  for (const option of options) {
    const km = haversineKm(at, option)
    if (km <= within(option) && km < bestKm) {
      best = option
      bestKm = km
    }
  }
  return best
}

/** The position is in the key because one country can have two cities of a name. */
function toGroup(name: string, countryCode: string | null, at: LngLat, known: boolean): CityGroup {
  return { key: `${countryCode ?? '??'}:${name}@${at.lat.toFixed(1)},${at.lng.toFixed(1)}`, name, countryCode, known }
}

type Spot = LngLat & { countryCode: string | null }

function destinationAt(at: Spot): Hub | null {
  return nearest(
    at,
    DESTINATIONS.filter((d) => d.cc === at.countryCode),
    (d) => d.km,
  )
}

function hubAt(at: Spot): Hub | null {
  return nearest(at, HUBS.get(at.countryCode ?? '') ?? [], () => CORE_KM)
}

/** The listed city or destination a point is in, whether or not you have been. */
export function knownCityAt(at: Spot): CityGroup | null {
  const hub = destinationAt(at) ?? hubAt(at)
  return hub && toGroup(hub.name, hub.cc, hub, true)
}

/**
 * placeId -> its group, for every place that belongs to one.
 *
 * Give it the visited places, first visited first: where no known city is near, the
 * earliest in the list names the group.
 */
export function groupPlacesByCity(places: AtlasPlace[]): Map<string, CityGroup> {
  const groups = new Map<string, CityGroup>()

  // 1. Places in a named destination or in a city proper.
  const visitedHubs = new Set<Hub>()
  const unsettled: AtlasPlace[] = []
  for (const place of places) {
    // A whole country is not in any city, wherever its centre happens to fall.
    if (place.kind === 'country') continue

    const destination = destinationAt(place)
    const hub = destination ?? hubAt(place)
    if (!hub) {
      unsettled.push(place)
      continue
    }
    if (!destination) visitedHubs.add(hub)
    groups.set(place.id, toGroup(hub.name, hub.cc, hub, true))
  }

  const leaders: (LngLat & { cc: string | null; group: CityGroup })[] = []
  // Only a place with a city name can start a cluster, so those go first: one
  // without a name can then join whichever it is near, whatever the order.
  const named = unsettled.filter((p) => p.cityName)
  for (const place of [...named, ...unsettled.filter((p) => !p.cityName)]) {
    // 2. Outings from a city you were in. One you never set foot in must not get a
    // stamp because you once passed 60 km from it, so only visited ones count.
    const hub = nearest(
      place,
      [...visitedHubs].filter((h) => h.cc === place.countryCode),
      () => REACH_KM,
    )
    if (hub) {
      groups.set(place.id, toGroup(hub.name, hub.cc, hub, true))
      continue
    }

    // 3. Whatever is left clusters around the earliest place in the list.
    const leader = nearest(
      place,
      leaders.filter((l) => l.cc === place.countryCode),
      () => LOOSE_KM,
    )
    if (leader) {
      groups.set(place.id, leader.group)
    } else if (place.cityName) {
      const group = toGroup(place.cityName, place.countryCode, place, false)
      leaders.push({ lat: place.lat, lng: place.lng, cc: place.countryCode, group })
      groups.set(place.id, group)
    }
  }
  return groups
}

/** placeId -> its city, for everywhere in the diary you have a visit to. */
export function visitedCities(index: AtlasIndex): Map<string, CityGroup> {
  // In order of first visit. That names a group no known city is near, and unlike
  // the number of visits it does not change as you add newer entries.
  return groupPlacesByCity([...new Map(index.chronological.map(({ place }) => [place.id, place])).values()])
}
