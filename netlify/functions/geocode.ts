import type { Config } from '@netlify/functions'
import { requireAuth } from '../lib/auth.ts'
import { reverse, search } from '../lib/geocode.ts'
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

  // Reverse mode: a dropped pin or an imported photo coordinate -> a name.
  if (lat && lng) {
    const latNum = Number(lat)
    const lngNum = Number(lng)
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      return fail(422, 'invalid_input', 'lat and lng must be numbers')
    }
    const result = await reverse(latNum, lngNum)
    return json({ results: result ? [result] : [] })
  }

  const q = url.searchParams.get('q')?.trim()
  if (!q) return fail(422, 'invalid_input', 'Provide ?q= or ?lat=&lng=')
  if (q.length < 2) return json({ results: [] })

  return json({ results: await search(q, 8) })
})

export const config: Config = { path: '/api/geocode' }
