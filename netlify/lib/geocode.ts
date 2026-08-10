import type { GeocodeResult, PlaceKind } from '../../shared/types.ts'

/**
 * Place lookup via Photon (komoot) with Nominatim as a fallback.
 *
 * Both are key-less, but they are still called from the server rather than the
 * browser: it keeps the shape uniform with every other outbound call, means the
 * user's IP is never exposed to them, and leaves one place to add a key if a
 * paid geocoder is ever swapped in.
 */

const PHOTON = 'https://photon.komoot.io'
const NOMINATIM = 'https://nominatim.openstreetmap.org'

// Nominatim's usage policy requires a real identifying User-Agent.
const UA = 'myWorldDiary/0.1 (personal travel diary; https://github.com/)'

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: {
    osm_id?: number
    osm_type?: string
    osm_key?: string
    osm_value?: string
    name?: string
    country?: string
    countrycode?: string
    city?: string
    district?: string
    county?: string
    state?: string
    street?: string
    housenumber?: string
    type?: string
  }
}

function kindFromPhoton(type: string | undefined): PlaceKind {
  switch (type) {
    case 'country':
      return 'country'
    case 'city':
    case 'district':
    case 'county':
    case 'state':
    case 'locality':
      return 'city'
    default:
      return 'spot'
  }
}

/** "Jantar Mantar, New Delhi, India" — what the search dropdown shows. */
function labelFor(p: PhotonFeature['properties']): string {
  const parts = [
    p.name,
    [p.housenumber, p.street].filter(Boolean).join(' ') || undefined,
    p.city ?? p.district ?? p.county,
    p.state,
    p.country,
  ].filter((v): v is string => Boolean(v))
  return [...new Set(parts)].join(', ')
}

function fromPhoton(f: PhotonFeature): GeocodeResult | null {
  const [lng, lat] = f.geometry?.coordinates ?? []
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  const p = f.properties ?? {}
  const name = p.name ?? p.city ?? p.state ?? p.country
  if (!name) return null

  return {
    name,
    label: labelFor(p),
    lat,
    lng,
    countryCode: p.countrycode?.toUpperCase() ?? null,
    countryName: p.country ?? null,
    cityName: p.city ?? p.district ?? p.county ?? null,
    osmId: p.osm_id ? `${p.osm_type ?? 'N'}${p.osm_id}` : null,
    kind: kindFromPhoton(p.type),
  }
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal })
  if (!res.ok) throw new Error(`${url} responded ${res.status}`)
  return res.json()
}

/** Forward geocode: free text -> ranked candidates. */
export async function search(query: string, limit = 8): Promise<GeocodeResult[]> {
  const signal = AbortSignal.timeout(8000)
  const url = `${PHOTON}/api/?q=${encodeURIComponent(query)}&limit=${limit}`

  try {
    const data = (await fetchJson(url, signal)) as { features?: PhotonFeature[] }
    const results = (data.features ?? []).map(fromPhoton).filter((r): r is GeocodeResult => !!r)
    if (results.length) return results
  } catch (err) {
    console.warn('[geocode] photon search failed, falling back to nominatim', err)
  }

  return searchNominatim(query, limit)
}

/** Reverse geocode: a coordinate -> the place it belongs to. Used by the importer. */
export async function reverse(lat: number, lng: number): Promise<GeocodeResult | null> {
  const [first] = await reverseMany(lat, lng, 1)
  return first ?? null
}

/**
 * Named places near a coordinate, nearest first.
 *
 * This is what a dropped pin needs. Reverse geocoding to a *single* result gives
 * you whatever feature happens to be closest — frequently a road, or the suburb,
 * when what you meant was the temple you were standing in. Offering the
 * candidates lets you say which, and "28.6271, 77.2166" never has to be the name
 * of a memory.
 *
 * Photon supports a limit on reverse lookups and orders by distance. Nominatim
 * does not, so the fallback can only ever return the one.
 */
export async function reverseMany(
  lat: number,
  lng: number,
  limit = 8,
): Promise<GeocodeResult[]> {
  const signal = AbortSignal.timeout(8000)
  const url = `${PHOTON}/reverse?lat=${lat}&lon=${lng}&limit=${limit}`

  try {
    const data = (await fetchJson(url, signal)) as { features?: PhotonFeature[] }
    const results = (data.features ?? []).map(fromPhoton).filter((r): r is GeocodeResult => !!r)
    // Two Photon features can share a name (a building and its address node);
    // the picker should not offer the same choice twice.
    const seen = new Set<string>()
    const unique = results.filter((r) => {
      const key = `${r.name}|${r.lat.toFixed(4)}|${r.lng.toFixed(4)}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (unique.length) return unique
  } catch (err) {
    console.warn('[geocode] photon reverse failed, falling back to nominatim', err)
  }

  const single = await reverseNominatim(lat, lng)
  return single ? [single] : []
}

interface NominatimPlace {
  lat: string
  lon: string
  name?: string
  display_name?: string
  osm_id?: number
  osm_type?: string
  addresstype?: string
  address?: {
    country?: string
    country_code?: string
    city?: string
    town?: string
    village?: string
    state?: string
  }
}

function fromNominatim(p: NominatimPlace): GeocodeResult | null {
  const lat = Number(p.lat)
  const lng = Number(p.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null

  const a = p.address ?? {}
  const name = p.name || p.display_name?.split(',')[0] || a.city || a.country
  if (!name) return null

  const type = p.addresstype
  const kind: PlaceKind =
    type === 'country' ? 'country' : type && ['city', 'town', 'village', 'state', 'county'].includes(type) ? 'city' : 'spot'

  return {
    name,
    label: p.display_name ?? name,
    lat,
    lng,
    countryCode: a.country_code?.toUpperCase() ?? null,
    countryName: a.country ?? null,
    cityName: a.city ?? a.town ?? a.village ?? null,
    osmId: p.osm_id ? `${(p.osm_type ?? 'n')[0]!.toUpperCase()}${p.osm_id}` : null,
    kind,
  }
}

async function searchNominatim(query: string, limit: number): Promise<GeocodeResult[]> {
  const signal = AbortSignal.timeout(8000)
  const url = `${NOMINATIM}/search?q=${encodeURIComponent(query)}&format=jsonv2&addressdetails=1&limit=${limit}`
  try {
    const data = (await fetchJson(url, signal)) as NominatimPlace[]
    return data.map(fromNominatim).filter((r): r is GeocodeResult => !!r)
  } catch (err) {
    console.error('[geocode] nominatim search failed', err)
    return []
  }
}

async function reverseNominatim(lat: number, lng: number): Promise<GeocodeResult | null> {
  const signal = AbortSignal.timeout(8000)
  const url = `${NOMINATIM}/reverse?lat=${lat}&lon=${lng}&format=jsonv2&addressdetails=1`
  try {
    const data = (await fetchJson(url, signal)) as NominatimPlace
    return fromNominatim(data)
  } catch (err) {
    console.error('[geocode] nominatim reverse failed', err)
    return null
  }
}
