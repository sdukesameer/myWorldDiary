import type { Config } from '@netlify/functions'
import { eq, inArray } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { newId } from '../lib/ids.ts'
import { pruneOrphanPlaces, upsertPlace } from '../lib/places.ts'
import { ValidationError, parseVisitInput } from '../lib/validate.ts'

/**
 * Which of the two routes this request is for.
 *
 * Three outcomes rather than "an id or not", because DELETE now means different
 * things on the collection and on an item, and "not an id" must not silently be
 * read as "the collection".
 *
 * That distinction is load-bearing. When a function returns 404, Netlify Dev
 * retries the same request against static fallbacks — `<path>.html`, `<path>.htm`,
 * `<path>/index.html` — and those retries reach the function too. With
 * `id === null` meaning "bulk delete", a genuine 404 from
 * `DELETE /api/visits/<gone>` came back as the *bulk* endpoint's "send some ids"
 * error, because `/api/visits/<gone>/index.html` parses as no id. Matching the
 * path exactly and 404ing anything else keeps the real answer.
 */
type Route =
  | { kind: 'collection' }
  | { kind: 'item'; id: string }
  | { kind: 'unknown' }

function routeOf(req: Request): Route {
  const { pathname } = new URL(req.url)
  if (/\/api\/visits\/?$/.test(pathname)) return { kind: 'collection' }
  const match = pathname.match(/\/api\/visits\/([^/]+)\/?$/)
  return match ? { kind: 'item', id: decodeURIComponent(match[1]!) } : { kind: 'unknown' }
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000)
}

async function create(req: Request): Promise<Response> {
  const body = await readJson<unknown>(req)
  const input = parseVisitInput(body)
  const db = getDb()

  const placeId = await upsertPlace(db, input.place)
  const id = newId('vst')

  await db.insert(schema.visits).values({
    id,
    placeId,
    tripId: input.tripId ?? null,
    visitedOn: input.visitedOn,
    endedOn: input.endedOn ?? null,
    precision: input.precision,
    title: input.title ?? null,
    notes: input.notes ?? null,
    rating: input.rating ?? null,
    tags: input.tags ?? [],
    source: 'manual',
  })

  const [created] = await db.select().from(schema.visits).where(eq(schema.visits.id, id)).limit(1)
  return json({ visit: created, placeId }, { status: 201 })
}

async function update(req: Request, id: string): Promise<Response> {
  const body = await readJson<unknown>(req)
  const input = parseVisitInput(body)
  const db = getDb()

  const [existing] = await db
    .select({ id: schema.visits.id })
    .from(schema.visits)
    .where(eq(schema.visits.id, id))
    .limit(1)
  if (!existing) return fail(404, 'not_found')

  const placeId = await upsertPlace(db, input.place)

  await db
    .update(schema.visits)
    .set({
      placeId,
      tripId: input.tripId ?? null,
      visitedOn: input.visitedOn,
      endedOn: input.endedOn ?? null,
      precision: input.precision,
      title: input.title ?? null,
      notes: input.notes ?? null,
      rating: input.rating ?? null,
      tags: input.tags ?? [],
      updatedAt: nowSeconds(),
    })
    .where(eq(schema.visits.id, id))

  // Moving a visit to a different place can strand the old one.
  await pruneOrphanPlaces(db)

  const [updated] = await db.select().from(schema.visits).where(eq(schema.visits.id, id)).limit(1)
  return json({ visit: updated, placeId })
}

async function remove(id: string): Promise<Response> {
  const db = getDb()
  const result = await db.delete(schema.visits).where(eq(schema.visits.id, id))
  if (!Number(result.rowsAffected ?? 0)) return fail(404, 'not_found')
  await pruneOrphanPlaces(db)
  return json({ deleted: id })
}

/** How many entries one bulk delete may remove. Guards a runaway client. */
const MAX_BULK_DELETE = 500

/**
 * Deletes many entries in one request.
 *
 * The alternative — one DELETE per checked row — means fifty round trips for a
 * fifty-row selection, and a half-finished delete if the network drops in the
 * middle. Doing it in one statement makes the outcome all-or-nothing from the
 * caller's point of view, and prunes orphaned places exactly once at the end
 * rather than after every row.
 */
async function removeMany(req: Request): Promise<Response> {
  const body = await readJson<{ ids?: unknown }>(req)
  const ids = Array.isArray(body?.ids)
    ? body.ids.filter((v): v is string => typeof v === 'string' && v.length > 0)
    : []

  if (!ids.length) return fail(422, 'invalid_input', 'Send { ids: ["vst_…", …] }')
  if (ids.length > MAX_BULK_DELETE) {
    return fail(422, 'too_many', `Delete at most ${MAX_BULK_DELETE} entries at a time`)
  }

  const db = getDb()
  const result = await db.delete(schema.visits).where(inArray(schema.visits.id, ids))
  const places = await pruneOrphanPlaces(db)

  return json({ deleted: Number(result.rowsAffected ?? 0), deletedPlaces: places })
}

export default handler(async (req: Request) => {
  const denied = await requireAuth(req)
  if (denied) return denied

  const route = routeOf(req)
  if (route.kind === 'unknown') return fail(404, 'not_found')

  try {
    switch (req.method) {
      case 'POST':
        if (route.kind === 'item') return methodNotAllowed(['PATCH', 'DELETE'])
        return await create(req)
      case 'PATCH':
        if (route.kind !== 'item') return fail(400, 'missing_id', 'PATCH /api/visits/:id')
        return await update(req, route.id)
      case 'DELETE':
        // On an item it removes that one entry; on the collection it reads a
        // list of ids from the body and removes all of them.
        return route.kind === 'item' ? await remove(route.id) : await removeMany(req)
      default:
        return methodNotAllowed(['POST', 'PATCH', 'DELETE'])
    }
  } catch (err) {
    if (err instanceof ValidationError) return fail(422, 'invalid_input', err.message)
    throw err
  }
})

export const config: Config = { path: ['/api/visits', '/api/visits/:id'] }
