/**
 * Turning something shared *into* the app into a place to add.
 *
 * The manifest's share_target sends whatever another app shared — usually a
 * Maps link with a name above it — to /share?title=&text=&url=. Maps apps
 * format these differently, so this reads the common shapes:
 *
 *   Google Maps   https://www.google.com/maps/place/Jantar+Mantar/@28.62,77.21,17z
 *                 https://maps.google.com/?q=Jantar+Mantar
 *                 "Jantar Mantar\nhttps://maps.app.goo.gl/abc" (short link: name in text)
 *   Apple Maps    https://maps.apple.com/?q=Jantar%20Mantar&ll=28.62,77.21
 *
 * Nothing here is fetched: a short link is never expanded, because following
 * an arbitrary shared URL from the server would be a request on a stranger's
 * behalf. The name next to it is almost always enough for the place search.
 */

export interface SharedPlace {
  /** What to type into the place search. */
  query: string
  /** Where the link pointed, when it said. */
  coordinate?: { lat: number; lng: number }
}

const URL_RE = /https?:\/\/[^\s<>"']+/gi

function validCoord(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
}

function fromUrl(raw: string): { name?: string; coordinate?: { lat: number; lng: number } } {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return {}
  }
  const out: { name?: string; coordinate?: { lat: number; lng: number } } = {}

  const place = u.pathname.match(/\/maps\/place\/([^/]+)/)
  if (place) {
    const raw = place[1]!.replace(/\+/g, ' ')
    try {
      out.name = decodeURIComponent(raw)
    } catch {
      // A malformed %-escape must not crash the app; the raw text is still useful.
      out.name = raw
    }
  }

  const q = u.searchParams.get('q') ?? u.searchParams.get('query') ?? u.searchParams.get('address')
  if (!out.name && q) {
    const asCoord = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/)
    if (asCoord) {
      const [lat, lng] = [Number(asCoord[1]), Number(asCoord[2])]
      if (validCoord(lat, lng)) out.coordinate = { lat, lng }
    } else out.name = q
  }

  const at = u.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/)
  const ll = u.searchParams.get('ll')?.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/)
  const pair = at ?? ll
  if (pair && !out.coordinate) {
    const [lat, lng] = [Number(pair[1]), Number(pair[2])]
    if (validCoord(lat, lng)) out.coordinate = { lat, lng }
  }
  return out
}

function clean(s: string | null | undefined): string {
  return (s ?? '')
    .replace(URL_RE, ' ')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean)
    ?.replace(/\s+/g, ' ')
    .slice(0, 120) ?? ''
}

export function sharedPlace(params: { title?: string | null; text?: string | null; url?: string | null }): SharedPlace | null {
  const urls = [params.url ?? '', ...((params.text ?? '').match(URL_RE) ?? [])].filter(Boolean)
  let name: string | undefined
  let coordinate: SharedPlace['coordinate']
  for (const u of urls) {
    const r = fromUrl(u)
    name ??= r.name
    coordinate ??= r.coordinate
  }
  const query = (name?.trim() || clean(params.text) || clean(params.title)).slice(0, 120)
  if (!query && !coordinate) return null
  return coordinate ? { query, coordinate } : { query }
}
