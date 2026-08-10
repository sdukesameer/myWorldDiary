import type { Config } from '@netlify/functions'
import { eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { newId } from '../lib/ids.ts'
import { pruneOrphanPlaces, upsertPlace } from '../lib/places.ts'

interface ImportEntry {
  name?: unknown
  lat?: unknown
  lng?: unknown
  date?: unknown
  cityName?: unknown
  countryName?: unknown
  countryCode?: unknown
  photoCount?: unknown
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const MAX_ENTRIES = 2000

/**
 * Bulk-creates diary entries from a reviewed Google Takeout import.
 *
 * Everything written here is tagged source: 'takeout', so a regretted import
 * is undone with a single DELETE rather than by hunting rows by hand — which
 * is why the client is allowed to send hundreds of entries at once.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'DELETE') return methodNotAllowed(['POST', 'DELETE'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const db = getDb()

  // Roll back every previously imported row.
  if (req.method === 'DELETE') {
    const result = await db.delete(schema.visits).where(eq(schema.visits.source, 'takeout'))
    const places = await pruneOrphanPlaces(db)
    return json({ deletedVisits: Number(result.rowsAffected ?? 0), deletedPlaces: places })
  }

  const body = await readJson<{ entries?: ImportEntry[] }>(req)
  const entries = body?.entries
  if (!Array.isArray(entries) || entries.length === 0) {
    return fail(422, 'invalid_input', 'Send { entries: [...] }')
  }
  if (entries.length > MAX_ENTRIES) {
    return fail(422, 'too_many', `Import at most ${MAX_ENTRIES} entries at a time`)
  }

  let created = 0
  const skipped: string[] = []

  for (const entry of entries) {
    const lat = Number(entry.lat)
    const lng = Number(entry.lng)
    const date = String(entry.date ?? '')
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : null

    if (!name || !ISO_DATE.test(date) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      skipped.push(name ?? date ?? 'unnamed entry')
      continue
    }
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      skipped.push(name)
      continue
    }

    const placeId = await upsertPlace(db, {
      name: name.slice(0, 200),
      kind: 'spot',
      lat,
      lng,
      countryCode: typeof entry.countryCode === 'string' ? entry.countryCode.slice(0, 2) : null,
      countryName: typeof entry.countryName === 'string' ? entry.countryName.slice(0, 100) : null,
      cityName: typeof entry.cityName === 'string' ? entry.cityName.slice(0, 120) : null,
    })

    const photoCount = Number(entry.photoCount)
    await db.insert(schema.visits).values({
      id: newId('vst'),
      placeId,
      visitedOn: date,
      precision: 'day',
      notes:
        Number.isFinite(photoCount) && photoCount > 0
          ? `Imported from Google Takeout — ${photoCount} photo${photoCount === 1 ? '' : 's'} taken here.`
          : 'Imported from Google Takeout.',
      tags: ['takeout'],
      source: 'takeout',
    })
    created++
  }

  return json({ created, skipped }, { status: 201 })
})

export const config: Config = { path: '/api/import/takeout' }
