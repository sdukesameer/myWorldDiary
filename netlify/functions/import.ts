import type { Config } from '@netlify/functions'
import { requireAuth } from '../lib/auth.ts'
import { type Db, getDb, schema } from '../lib/db.ts'
import type { BatchItem } from 'drizzle-orm/batch'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { photoStore, uploadKey } from '../lib/photoStore.ts'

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

/** The longest a restore waits on the photo store. */
const PHOTO_CHECK_MS = 5000

/**
 * Clears uploaded photos whose file is gone.
 *
 * The backup holds an upload's address, not the picture, and deleting a place
 * deletes its file. Without this the place comes back with a broken image, where a
 * cleared one is simply looked up again.
 */
async function withoutMissingUploads<T extends { photoUrl?: string | null }>(places: T[]): Promise<T[]> {
  const keys = [...new Set(places.map((p) => uploadKey(p.photoUrl)).filter((k): k is string => k !== null))]
  if (!keys.length) return places
  const gone = new Set<string>()
  const store = photoStore()
  // Asked file by file with a strong read: the store's list can still name a file
  // deleted a moment ago. One that cannot be checked in time is kept, because the
  // store retries for so long that a restore would otherwise run out of time.
  let late = false
  const check = async () => {
    for (let i = 0; i < keys.length && !late; i += 25) {
      await Promise.all(
        keys.slice(i, i + 25).map(async (key) => {
          const found = await store
            .getMetadata(key, { consistency: 'strong' })
            .catch(() => store.getMetadata(key))
            .catch((err: unknown) => {
              console.warn('[import] could not check an uploaded photo', err)
              return undefined
            })
          if (found === null) gone.add(key)
        }),
      )
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      late = true
      console.warn('[import] gave up checking uploaded photos')
      resolve()
    }, PHOTO_CHECK_MS)
  })
  await Promise.race([check(), limit])
  clearTimeout(timer)
  return places.map((p) =>
    gone.has(uploadKey(p.photoUrl) ?? '') ? { ...p, photoUrl: null, photoSource: null, photoAttribution: null } : p,
  )
}

async function inBatches(db: Db, queries: BatchItem<'sqlite'>[]) {
  for (let i = 0; i < queries.length; i += 100) {
    const [first, ...rest] = queries.slice(i, i + 100)
    if (first) await db.batch([first, ...rest])
  }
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
  const at = (row: { lat: number; lng: number }) => Number.isFinite(row.lat) && Number.isFinite(row.lng)

  const trips = (body.trips ?? []).filter((t) => t?.id && t.title)
  const places = await withoutMissingUploads(
    (body.places ?? []).filter((p) => p?.id && p.name && at(p)).map(safePhoto),
  )
  const visits = (body.visits ?? []).filter((v) => v?.id && v.placeId && v.visitedOn)
  // Last, and like the others keyed on its original id — wishlist.place_id is
  // unique, so a place already wished for is skipped rather than duplicated.
  const wishlist = (body.wishlist ?? []).filter((w) => w?.id && w.placeId)
  const pins = (body.pins ?? []).filter((p) => p?.id && p.label && at(p))

  // In batches: one round trip a row would not finish a long diary within the
  // function's time limit.
  await inBatches(db, trips.map((row) => db.insert(schema.trips).values(row).onConflictDoNothing()))
  await inBatches(db, places.map((row) => db.insert(schema.places).values(row).onConflictDoNothing()))
  await inBatches(db, visits.map((row) => db.insert(schema.visits).values(row).onConflictDoNothing()))
  await inBatches(db, wishlist.map((row) => db.insert(schema.wishlist).values(row).onConflictDoNothing()))
  await inBatches(db, pins.map((row) => db.insert(schema.pins).values(row).onConflictDoNothing()))

  return json({ 
    restored: {
      trips: trips.length,
      places: places.length,
      visits: visits.length,
      wishlist: wishlist.length,
      pins: pins.length,
    },
   })
})

export const config: Config = { path: '/api/import' }
