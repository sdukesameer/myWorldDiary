import type { Config } from '@netlify/functions'
import { eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { newId } from '../lib/ids.ts'
import { pruneOrphanPlaces, upsertPlace } from '../lib/places.ts'
import { ValidationError, parsePlaceInput } from '../lib/validate.ts'

interface WishBody {
  place?: unknown
  note?: unknown
}

function idFromPath(req: Request): string | null {
  const match = new URL(req.url).pathname.match(/\/api\/wishlist\/([^/]+)$/)
  return match ? decodeURIComponent(match[1]!) : null
}

/**
 * Places you want to go.
 *
 * These share the `places` table with visited entries rather than getting one of
 * their own, which is the whole reason a wish can be promoted to a visit without
 * re-geocoding anything: adding a visit for the same place reuses the row, and
 * the wishlist entry is simply deleted. `wishlist.place_id` is unique, so
 * wishing for the same place twice is a no-op rather than a duplicate pin.
 */
export default handler(async (req: Request) => {
  const denied = await requireAuth(req)
  if (denied) return denied

  const db = getDb()
  const id = idFromPath(req)

  try {
    switch (req.method) {
      case 'GET':
        return json({ wishes: await db.select().from(schema.wishlist) })

      case 'POST': {
        const body = await readJson<WishBody>(req)
        if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON object')

        const place = parsePlaceInput(body.place)
        const note =
          typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : null

        const placeId = await upsertPlace(db, place)

        // Already wished for: return the existing row rather than erroring, so
        // tapping "add to wishlist" twice is harmless.
        const [existing] = await db
          .select()
          .from(schema.wishlist)
          .where(eq(schema.wishlist.placeId, placeId))
          .limit(1)
        if (existing) return json({ wish: existing })

        const wishId = newId('wsh')
        await db.insert(schema.wishlist).values({ id: wishId, placeId, note })
        const [created] = await db
          .select()
          .from(schema.wishlist)
          .where(eq(schema.wishlist.id, wishId))
          .limit(1)
        return json({ wish: created }, { status: 201 })
      }

      case 'DELETE': {
        if (!id) return fail(400, 'missing_id', 'DELETE /api/wishlist/:id')
        const result = await db.delete(schema.wishlist).where(eq(schema.wishlist.id, id))
        if (!Number(result.rowsAffected ?? 0)) return fail(404, 'not_found')
        // A place kept alive only by this wish should not outlive it.
        await pruneOrphanPlaces(db)
        return json({ deleted: id })
      }

      default:
        return methodNotAllowed(['GET', 'POST', 'DELETE'])
    }
  } catch (err) {
    if (err instanceof ValidationError) return fail(422, 'invalid_input', err.message)
    throw err
  }
})

export const config: Config = { path: ['/api/wishlist', '/api/wishlist/:id'] }
