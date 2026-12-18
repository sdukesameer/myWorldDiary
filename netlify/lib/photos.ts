import type { PhotoResult } from '../../shared/types.ts'

/**
 * The photo cascade.
 *
 * Google Photos cannot serve this app: the `photoslibrary.readonly` scope was
 * removed on 2025-03-31, the Picker API only returns URLs that expire after
 * ~60 minutes, and Google deliberately withholds GPS data through that API.
 * Google Places photos require a Cloud billing account with a card on file.
 * So imagery comes from these free, key-less sources instead, and we store only
 * the resulting URL — never the bytes — which keeps storage cost at ~100 bytes
 * per place and removes any possibility of a hosting bill.
 *
 * Order matters, and is tuned for relevance rather than mere proximity:
 *
 *   1. The Wikipedia article whose *title* matches the place name, accepted
 *      only if its own coordinates are near the place. Name + location
 *      agreeing is the strongest signal that the photo is of the thing you
 *      mean, and it is what gets Jantar Mantar a picture of Jantar Mantar.
 *   2. The lead image of the nearest article, when the name matches nothing.
 *   3. Any photo on Commons geotagged nearby — broad coverage, but the least
 *      discriminating, so it goes last among the real sources. Proximity alone
 *      happily returns a photo of the street outside.
 *   4. A map crop, which can never fail.
 */

const COMMONS = 'https://commons.wikimedia.org/w/api.php'
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php'

// Wikimedia's API policy requires a descriptive User-Agent that identifies the
// application. Requests with a generic or absent one are throttled hard.
const UA = 'myWorldDiary/0.1 (personal travel diary; +https://github.com/topics/myworlddiary)'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Fetches from a MediaWiki API, backing off once on a 429.
 *
 * In normal use a place is looked up exactly once ever and the result is cached
 * on the row, so throttling is rare. It does happen when the Takeout importer
 * resolves a long backlog, and losing a photo to a transient 429 would mean
 * that place silently falls through to a map crop forever.
 */
async function wikiFetch(url: string, attempt = 0): Promise<any> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  })

  if (res.status === 429 && attempt < 2) {
    const retryAfter = Number(res.headers.get('retry-after'))
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 800 * (attempt + 1)
    // Cap the wait: a serverless function has a hard execution limit, and a
    // slow photo is much worse than no photo.
    await sleep(Math.min(waitMs, 2000))
    return wikiFetch(url, attempt + 1)
  }

  if (!res.ok) throw new Error(`${url} responded ${res.status}`)
  return res.json()
}

function stripHtml(html: string | undefined): string | null {
  if (!html) return null
  // Repeat until nothing changes: one pass over "<scr<script>ipt>" leaves "<script>".
  // Then drop any lone angle brackets, so the result can never read as markup.
  let text = html
  for (let prev = ''; prev !== text; ) {
    prev = text
    text = text.replace(/<[^>]*>/g, '')
  }
  text = text.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  return text || null
}

/** Photos on Wikimedia Commons geotagged within `radius` metres of the point. */
async function fromCommons(lat: number, lng: number, radius = 1000): Promise<PhotoResult | null> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'geosearch',
    ggscoord: `${lat}|${lng}`,
    ggsradius: String(radius),
    ggslimit: '10',
    ggsnamespace: '6', // File:
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '1200',
  })

  const data = await wikiFetch(`${COMMONS}?${params}`)
  const pages: any[] = data?.query?.pages ?? []

  for (const page of pages) {
    const info = page?.imageinfo?.[0]
    const url: string | undefined = info?.thumburl ?? info?.url
    if (!url || !/\.(jpe?g|png|webp)$/i.test(url)) continue

    const meta = info?.extmetadata ?? {}
    const artist = stripHtml(meta?.Artist?.value)
    const license = stripHtml(meta?.LicenseShortName?.value)
    const attribution = [artist, license, 'via Wikimedia Commons']
      .filter(Boolean)
      .join(' · ')

    return { photoUrl: url, photoAttribution: attribution, photoSource: 'wikimedia' }
  }
  return null
}

/** The lead image of the Wikipedia article nearest the point. */
async function fromWikipediaNearby(lat: number, lng: number, radius = 1500): Promise<PhotoResult | null> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'geosearch',
    ggscoord: `${lat}|${lng}`,
    ggsradius: String(radius),
    ggslimit: '5',
    prop: 'pageimages',
    piprop: 'original',
  })

  const data = await wikiFetch(`${WIKIPEDIA}?${params}`)
  const pages: any[] = data?.query?.pages ?? []

  for (const page of pages) {
    const url: string | undefined = page?.original?.source
    if (!url) continue
    return {
      photoUrl: url,
      photoAttribution: `${page.title} · via Wikipedia`,
      photoSource: 'wikimedia',
    }
  }
  return null
}

/** Kilometres between two coordinates — used to sanity-check a title match. */
function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Lead image of the Wikipedia article matching the place's name.
 *
 * The coordinate check is the important part: a title search for "Victoria
 * Memorial" matches the London one just as happily as the Kolkata one, and
 * without verifying position you would get a confident photo of the wrong
 * continent. Articles with no coordinates at all are rejected for the same
 * reason.
 */
async function fromWikipediaTitle(
  name: string,
  lat: number,
  lng: number,
  maxDistanceKm = 30,
): Promise<PhotoResult | null> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'search',
    gsrsearch: name,
    gsrlimit: '5',
    prop: 'pageimages|coordinates',
    piprop: 'original',
  })

  const data = await wikiFetch(`${WIKIPEDIA}?${params}`)
  const pages: any[] = data?.query?.pages ?? []

  for (const page of pages) {
    const url: string | undefined = page?.original?.source
    const coord = page?.coordinates?.[0]
    if (!url || !coord) continue
    if (distanceKm(lat, lng, coord.lat, coord.lon) > maxDistanceKm) continue

    return {
      photoUrl: url,
      photoAttribution: `${page.title} · via Wikipedia`,
      photoSource: 'wikimedia',
    }
  }
  return null
}

/**
 * Last resort: the OpenStreetMap raster tile containing the point, so a place
 * always has *something* to show rather than an empty card. One request per
 * place for the lifetime of the app, since the result is cached in the DB.
 */
function mapCrop(lat: number, lng: number, zoom = 13): PhotoResult {
  const n = 2 ** zoom
  const x = Math.floor(((lng + 180) / 360) * n)
  const latRad = (lat * Math.PI) / 180
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  )
  return {
    photoUrl: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`,
    photoAttribution: '© OpenStreetMap contributors',
    photoSource: 'staticmap',
  }
}

export async function findPhoto(
  name: string,
  lat: number,
  lng: number,
): Promise<PhotoResult> {
  const attempts: Array<() => Promise<PhotoResult | null>> = [
    () => fromWikipediaTitle(name, lat, lng, 30),
    () => fromWikipediaNearby(lat, lng, 1200),
    () => fromCommons(lat, lng, 800),
    () => fromWikipediaNearby(lat, lng, 6000),
    () => fromCommons(lat, lng, 5000),
  ]

  for (const attempt of attempts) {
    try {
      const result = await attempt()
      if (result?.photoUrl) return result
    } catch (err) {
      // A single upstream hiccup should degrade to the next tier, not 500.
      console.warn('[photos] tier failed, trying next', err)
    }
  }

  return mapCrop(lat, lng)
}
