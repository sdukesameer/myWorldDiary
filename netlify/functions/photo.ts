import type { Config } from '@netlify/functions'
import { eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { clientIp, fail, handler, json, methodNotAllowed } from '../lib/http.ts'
import { findPhoto } from '../lib/photos.ts'
import { rateLimit } from '../lib/rateLimit.ts'

/**
 * Resolves a photo for a place and caches the URL on the row.
 *
 * Each place therefore hits Wikimedia exactly once in its lifetime; every
 * later page load reads the cached URL straight out of /api/atlas. Only the
 * URL is stored, never the image bytes, so this costs ~100 bytes per place
 * and cannot produce a hosting bill.
 *
 * Pass ?refresh=1 to re-run the cascade for a place whose photo you dislike.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'GET') return methodNotAllowed(['GET', 'POST'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const verdict = await rateLimit({
    bucket: 'photo',
    key: clientIp(req),
    limit: 60,
    windowSeconds: 60,
  })
  if (!verdict.allowed) {
    return json(
      { error: 'rate_limited', retryAfter: verdict.retryAfter },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfter) } },
    )
  }

  const url = new URL(req.url)
  const refresh = url.searchParams.get('refresh') === '1'
  const placeId = url.searchParams.get('placeId')
  const db = getDb()

  // Mode A: resolve for a place already in the diary, and cache the result.
  if (placeId) {
    const [place] = await db
      .select()
      .from(schema.places)
      .where(eq(schema.places.id, placeId))
      .limit(1)
    if (!place) return fail(404, 'not_found')

    // You removed the photo here, so only asking for one brings one back.
    if (place.photoSource === 'none' && !refresh) {
      return json({ photoUrl: null, photoAttribution: null, photoSource: 'none' })
    }

    // A photo you set by hand always wins and is never overwritten.
    if (place.photoUrl && (place.photoSource === 'manual' || place.photoSource === 'upload')) {
      return json({
        photoUrl: place.photoUrl,
        photoAttribution: place.photoAttribution,
        photoSource: place.photoSource,
      })
    }

    if (place.photoUrl && !refresh) {
      return json({
        photoUrl: place.photoUrl,
        photoAttribution: place.photoAttribution,
        photoSource: place.photoSource,
      })
    }

    const found = await findPhoto(place.name, place.lat, place.lng)
    await db
      .update(schema.places)
      .set({
        photoUrl: found.photoUrl,
        photoAttribution: found.photoAttribution,
        photoSource: found.photoSource,
        photoFetchedAt: Math.floor(Date.now() / 1000),
        updatedAt: Math.floor(Date.now() / 1000),
      })
      .where(eq(schema.places.id, place.id))

    return json(found)
  }

  // Mode B: preview a photo for a place that has not been saved yet, so the
  // add-place form can show one before you commit the entry.
  const name = url.searchParams.get('name')?.trim()
  const lat = Number(url.searchParams.get('lat'))
  const lng = Number(url.searchParams.get('lng'))
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return fail(422, 'invalid_input', 'Provide ?placeId= or ?name=&lat=&lng=')
  }
  if (name.length > 200 || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return fail(422, 'invalid_input', 'name, lat or lng is out of range')
  }

  return json(await findPhoto(name, lat, lng))
})

export const config: Config = { path: '/api/photo' }
