import type { Config } from '@netlify/functions'
import { requireAuth } from '../lib/auth.ts'
import { reverseMany, search } from '../lib/geocode.ts'
import { clientIp, fail, handler, json, methodNotAllowed } from '../lib/http.ts'
import { rateLimit } from '../lib/rateLimit.ts'

/**
 * Server-side geocoding proxy.
 *
 * The browser never calls Photon or Nominatim directly. Beyond keeping the
 * pattern uniform for any future keyed provider, this stops a scraper from
 * burning through the upstream services' per-IP allowance using *this*
 * deployment's identity and getting it blocked.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'GET') return methodNotAllowed(['GET'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const verdict = await rateLimit({
    bucket: 'geocode',
    key: clientIp(req),
    limit: 120,
    windowSeconds: 60,
  })
  if (!verdict.allowed) {
    return json(
      { error: 'rate_limited', retryAfter: verdict.retryAfter },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfter) } },
    )
  }

  const url = new URL(req.url)
  const lat = url.searchParams.get('lat')
  const lng = url.searchParams.get('lng')

  // Reverse mode: a dropped pin or an imported photo coordinate -> name(s).
  //
  // `limit` decides between the two callers. The Takeout importer wants the one
  // best guess for a photo's coordinate; a long-press on the globe wants the
  // shortlist, so you can pick the temple rather than the road outside it.
  if (lat && lng) {
    const latNum = Number(lat)
    const lngNum = Number(lng)
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      return fail(422, 'invalid_input', 'lat and lng must be numbers')
    }
    if (Math.abs(latNum) > 90 || Math.abs(lngNum) > 180) {
      return fail(422, 'invalid_input', 'lat and lng are out of range')
    }
    const requested = Number(url.searchParams.get('limit') ?? 1)
    const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 10) : 1
    return json({ results: await reverseMany(latNum, lngNum, limit) })
  }

  const q = url.searchParams.get('q')?.trim()
  if (!q) return fail(422, 'invalid_input', 'Provide ?q= or ?lat=&lng=')
  if (q.length < 2) return json({ results: [] })
  // No real place name is this long; refuse rather than relay it upstream.
  if (q.length > 200) return fail(422, 'invalid_input', 'Search text is too long (max 200)')

  // `?in=IN,AE,SG` — the countries already in the diary, used as a ranking
  // tiebreak. Capped and shape-checked because it arrives from the client.
  const preferred = (url.searchParams.get('in') ?? '')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c))
    .slice(0, 30)

  return json({ results: await search(q, 8, preferred) })
})

export const config: Config = { path: '/api/geocode' }
