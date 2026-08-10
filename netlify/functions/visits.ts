import type { Config } from '@netlify/functions'
import { eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { newId } from '../lib/ids.ts'
import { pruneOrphanPlaces, upsertPlace } from '../lib/places.ts'
import { ValidationError, parseVisitInput } from '../lib/validate.ts'

function idFromPath(req: Request): string | null {
  const { pathname } = new URL(req.url)
  const match = pathname.match(/\/api\/visits\/([^/]+)$/)
  return match ? decodeURIComponent(match[1]!) : null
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

export default handler(async (req: Request) => {
  const denied = await requireAuth(req)
  if (denied) return denied

  const id = idFromPath(req)

  try {
    switch (req.method) {
      case 'POST':
        if (id) return methodNotAllowed(['PATCH', 'DELETE'])
        return await create(req)
      case 'PATCH':
        if (!id) return fail(400, 'missing_id', 'PATCH /api/visits/:id')
        return await update(req, id)
      case 'DELETE':
        if (!id) return fail(400, 'missing_id', 'DELETE /api/visits/:id')
        return await remove(id)
      default:
        return methodNotAllowed(['POST', 'PATCH', 'DELETE'])
    }
  } catch (err) {
    if (err instanceof ValidationError) return fail(422, 'invalid_input', err.message)
    throw err
  }
})

export const config: Config = { path: ['/api/visits', '/api/visits/:id'] }
