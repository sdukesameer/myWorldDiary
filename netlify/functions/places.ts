import type { Config } from '@netlify/functions'
import { eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { deleteUnusedUploads, uploadKey } from '../lib/photoStore.ts'
import { photoAfterMerge } from '../lib/places.ts'

/**
 * Folds one place row into another.
 *
 * Everything that points at `dropId` is repointed at `keepId` and the empty row is
 * removed. This is the write half of duplicate detection: the client decides which
 * pairs are really the same doorway, and this performs the move.
 *
 * Nothing is deleted except the now-unreferenced place, and its uploaded photo when
 * the kept place already has one of yours, which you are asked about first. Visits keep
 * their ids, dates, notes, tags and trips — a merge changes *where* a memory is pinned, never
 * the memory. That is what makes it safe to offer on a diary of a hundred entries
 * with no undo.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'POST') return methodNotAllowed(['POST'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const body = await readJson<{ keepId?: unknown; dropId?: unknown; deletePhoto?: unknown }>(req)
  const keepId = typeof body?.keepId === 'string' ? body.keepId : null
  const dropId = typeof body?.dropId === 'string' ? body.dropId : null

  if (!keepId || !dropId) return fail(422, 'invalid_input', 'Send { keepId, dropId }')
  if (keepId === dropId) return fail(422, 'invalid_input', 'Those are the same place')

  const db = getDb()
  const rows = await db.select().from(schema.places)
  const keep = rows.find((p) => p.id === keepId)
  const drop = rows.find((p) => p.id === dropId)
  if (!keep || !drop) return fail(404, 'not_found', 'One of those places no longer exists')

  // An uploaded picture has no other copy, so losing one needs a yes. Asked before
  // anything moves.
  const photo = photoAfterMerge(keep, drop)
  const lost = uploadKey(drop.photoUrl)
  if (lost && lost !== uploadKey(photo.photoUrl) && body?.deletePhoto !== true) {
    return fail(409, 'photo_would_be_deleted', `Merging deletes the photo you uploaded for “${drop.name}”.`)
  }

  // Visits first: if this is the last statement to succeed, the worst outcome is
  // an orphaned place row, which is inert. Deleting the place first could orphan
  // the visits instead, which would hide real entries.
  const moved = await db
    .update(schema.visits)
    .set({ placeId: keepId })
    .where(eq(schema.visits.placeId, dropId))

  // A wish on the dropped row moves too, unless the kept row already has one —
  // the table is one-wish-per-place, so a blind update would collide.
  const wishes = await db.select().from(schema.wishlist)
  const keepWish = wishes.find((w) => w.placeId === keepId)
  const dropWish = wishes.find((w) => w.placeId === dropId)
  if (dropWish) {
    if (keepWish) await db.delete(schema.wishlist).where(eq(schema.wishlist.id, dropWish.id))
    else await db.update(schema.wishlist).set({ placeId: keepId }).where(eq(schema.wishlist.id, dropWish.id))
  }

  if (photo !== keep) {
    await db
      .update(schema.places)
      .set({
        photoUrl: photo.photoUrl,
        photoAttribution: photo.photoAttribution,
        photoSource: photo.photoSource,
      })
      .where(eq(schema.places.id, keepId))
  }

  await db.delete(schema.places).where(eq(schema.places.id, dropId))
  await deleteUnusedUploads(db, [drop.photoUrl])

  return json({
    ok: true,
    keepId,
    dropId,
    movedVisits: Number(moved.rowsAffected ?? 0),
  })
})

export const config: Config = { path: '/api/places/merge' }
