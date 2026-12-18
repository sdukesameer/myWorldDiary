import type { Config } from '@netlify/functions'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'

interface BackupFile {
  version?: number
  places?: (typeof schema.places.$inferInsert)[]
  visits?: (typeof schema.visits.$inferInsert)[]
  trips?: (typeof schema.trips.$inferInsert)[]
  /** Added in version 2; absent from every version 1 backup. */
  wishlist?: (typeof schema.wishlist.$inferInsert)[]
  /** Added in version 3. */
  pins?: (typeof schema.pins.$inferInsert)[]
}

/**
 * Backup versions this can read.
 *
 * Both are accepted rather than only the newest, because the whole promise of
 * the export is that your history is never stranded — a backup taken last year
 * has to keep restoring. Version 2 only *adds* a wishlist array, so a version 1
 * file is a version 2 file with one key missing.
 */
const SUPPORTED_VERSIONS = [1, 2, 3]

/**
 * Where a restored photo URL may point: the same rule the entry form enforces
 * (https:// or /photos/), plus this app's own upload route. A backup is a file
 * from disk, so it is treated like any other input — a hand-edited one must not
 * be able to plant a javascript:, data: or http: URL the form would refuse.
 */
const SAFE_PHOTO_URL = /^(https:\/\/|\/photos\/|\/api\/photo\/file\?key=)/

function safePhoto<T extends { photoUrl?: string | null; photoSource?: string | null }>(row: T): T {
  if (row.photoUrl == null) return row
  if (typeof row.photoUrl === 'string' && row.photoUrl.length <= 2000 && SAFE_PHOTO_URL.test(row.photoUrl)) {
    return row
  }
  return { ...row, photoUrl: null, photoSource: null }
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
  if (!SUPPORTED_VERSIONS.includes(Number(body.version))) {
    return fail(
      422,
      'unsupported_version',
      `Backup version ${body.version} is not supported (expected ${SUPPORTED_VERSIONS.join(' or ')})`,
    )
  }

  const db = getDb()
  let trips = 0
  let places = 0
  let visits = 0
  let wishlist = 0
  let pins = 0

  for (const trip of body.trips ?? []) {
    if (!trip?.id || !trip.title) continue
    await db.insert(schema.trips).values(trip).onConflictDoNothing()
    trips++
  }

  for (const place of body.places ?? []) {
    if (!place?.id || !place.name) continue
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue
    await db.insert(schema.places).values(safePhoto(place)).onConflictDoNothing()
    places++
  }

  for (const visit of body.visits ?? []) {
    if (!visit?.id || !visit.placeId || !visit.visitedOn) continue
    await db.insert(schema.visits).values(visit).onConflictDoNothing()
    visits++
  }

  // Last, and like the others keyed on its original id — wishlist.place_id is
  // unique, so a place already wished for is skipped rather than duplicated.
  for (const wish of body.wishlist ?? []) {
    if (!wish?.id || !wish.placeId) continue
    await db.insert(schema.wishlist).values(wish).onConflictDoNothing()
    wishlist++
  }

  for (const pin of body.pins ?? []) {
    if (!pin?.id || !pin.label) continue
    if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) continue
    await db.insert(schema.pins).values(pin).onConflictDoNothing()
    pins++
  }

  return json({ restored: { trips, places, visits, wishlist, pins } })
})

export const config: Config = { path: '/api/import' }
