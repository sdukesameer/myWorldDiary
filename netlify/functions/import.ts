import type { Config } from '@netlify/functions'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'

interface BackupFile {
  version?: number
  places?: (typeof schema.places.$inferInsert)[]
  visits?: (typeof schema.visits.$inferInsert)[]
  trips?: (typeof schema.trips.$inferInsert)[]
}

/**
 * Restores a backup produced by GET /api/export.
 *
 * Rows keep their original ids and are inserted with onConflictDoNothing, so
 * restoring on top of existing data merges rather than duplicating — and
 * re-running the same restore twice is a no-op instead of a mess.
 *
 * Order matters: places before visits, because visits reference them.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'POST') return methodNotAllowed(['POST'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const body = await readJson<BackupFile>(req)
  if (!body || typeof body !== 'object') {
    return fail(422, 'invalid_input', 'Expected a backup file produced by /api/export')
  }
  if (body.version !== 1) {
    return fail(422, 'unsupported_version', `Backup version ${body.version} is not supported`)
  }

  const db = getDb()
  let trips = 0
  let places = 0
  let visits = 0

  for (const trip of body.trips ?? []) {
    if (!trip?.id || !trip.title) continue
    await db.insert(schema.trips).values(trip).onConflictDoNothing()
    trips++
  }

  for (const place of body.places ?? []) {
    if (!place?.id || !place.name) continue
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue
    await db.insert(schema.places).values(place).onConflictDoNothing()
    places++
  }

  for (const visit of body.visits ?? []) {
    if (!visit?.id || !visit.placeId || !visit.visitedOn) continue
    await db.insert(schema.visits).values(visit).onConflictDoNothing()
    visits++
  }

  return json({ restored: { trips, places, visits } })
})

export const config: Config = { path: '/api/import' }
