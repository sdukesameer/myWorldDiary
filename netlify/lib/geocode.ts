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
    osmKey: p.osm_key ?? null,
    osmValue: p.osm_value ?? null,
  }
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal })
  if (!res.ok) throw new Error(`${url} responded ${res.status}`)
  return res.json()
}

/**
 * How much a kind of OSM feature looks like somewhere you would write about.
 *
 * Photon ranks by its own relevance model, which is not this one. Searching
 * "Machu Picchu" put a `natural=peak` in Washington State above the
 * `place=locality` in Peru — both exact name matches, so name similarity cannot
 * separate them. What separates them is what kind of thing they are: a travel
 * diary is about destinations, and a street or a railway platform that happens to
 * carry a famous name is almost never the one you meant.
 *
 * Keyed on Photon's `osm_key`, with a few `osm_value` exceptions.
 */
const CLASS_SCORE: Record<string, number> = {
  historic: 60,
  tourism: 58,
  place: 55,
  leisure: 45,
  natural: 40,
  amenity: 30,
  building: 18,
  shop: 15,
  office: 12,
  aeroway: 12,
  railway: 10,
  // A road named after a landmark is the classic false positive.
  highway: 2,
}

/** Photon's own coarse `type`, which mostly tracks administrative scale. */
const TYPE_SCORE: Record<string, number> = {
  country: 30,
  state: 24,
  county: 18,
  city: 24,
  district: 16,
  locality: 18,
  other: 10,
  street: 1,
  house: 6,
}

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase()

/**
 * Reorders Photon's candidates for a travel diary.
 *
 * Preferred countries come from the caller — the countries already in the diary.
 * Somewhere you have been before is a better guess than somewhere you have not,
 * and it costs nothing to say so; it is a tiebreak, never enough on its own to
 * outrank a much more significant feature elsewhere.
 */
function scoreFeature(f: PhotonFeature, folded: string, preferred: Set<string>): number {
  const p = f.properties ?? {}
  let score = 0

  const name = p.name ? fold(p.name) : ''
  if (name === folded) score += 45
  else if (name.startsWith(folded)) score += 20

  score += CLASS_SCORE[p.osm_key ?? ''] ?? 20
  score += TYPE_SCORE[p.type ?? 'other'] ?? 10

  // A peak or dam is a real destination; a residential street is not, whatever
  // its key says.
  if (p.osm_value === 'residential' || p.osm_value === 'platform') score -= 25

  if (p.countrycode && preferred.has(p.countrycode.toUpperCase())) score += 25

  return score
}

/** Forward geocode: free text -> candidates, ranked for a travel diary. */
export async function search(
  query: string,
  limit = 8,
  preferredCountries: string[] = [],
): Promise<GeocodeResult[]> {
  const signal = AbortSignal.timeout(8000)
  // Over-fetch so the re-ranking has something to promote from: the answer we
  // want is sometimes Photon's fifth result.
  const fetchLimit = Math.min(Math.max(limit * 2, 10), 20)
  const url = `${PHOTON}/api/?q=${encodeURIComponent(query)}&limit=${fetchLimit}`

  try {
    const data = (await fetchJson(url, signal)) as { features?: PhotonFeature[] }
    const features = data.features ?? []
    if (features.length) {
      const folded = fold(query)
      const preferred = new Set(preferredCountries.map((c) => c.toUpperCase()))
      const ranked = features
        .map((f, i) => ({ f, i, score: scoreFeature(f, folded, preferred) }))
        // Photon's own order breaks ties, so an equal-scoring pair keeps the
        // upstream relevance rather than being shuffled arbitrarily.
        .sort((a, b) => b.score - a.score || a.i - b.i)
        .map((entry) => fromPhoton(entry.f))
        .filter((r): r is GeocodeResult => !!r)
        .slice(0, limit)
      if (ranked.length) return ranked
    }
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
  category?: string
  type?: string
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
    // Nominatim reports the class differently; `type` is the closest equivalent
    // and is enough for the tag mapping to work off.
    osmKey: p.category ?? null,
    osmValue: p.type ?? null,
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
