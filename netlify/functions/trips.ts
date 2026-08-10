import type { Config } from '@netlify/functions'
import { asc, eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { newId } from '../lib/ids.ts'
import { ValidationError } from '../lib/validate.ts'

interface TripBody {
  title?: unknown
  startDate?: unknown
  endDate?: unknown
  notes?: unknown
  color?: unknown
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function parse(body: TripBody | null) {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON object')

  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!title) throw new ValidationError('title is required')
  if (title.length > 200) throw new ValidationError('title is too long (max 200)')

  const date = (value: unknown, field: string) => {
    if (value === undefined || value === null || value === '') return null
    if (typeof value !== 'string' || !ISO_DATE.test(value)) {
      throw new ValidationError(`${field} must look like YYYY-MM-DD`)
    }
    return value
  }

  const color = typeof body.color === 'string' ? body.color.trim() : null
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) {
    throw new ValidationError('color must be a hex value like #38bdf8')
  }

  return {
    title,
    startDate: date(body.startDate, 'startDate'),
    endDate: date(body.endDate, 'endDate'),
    notes: typeof body.notes === 'string' ? body.notes.slice(0, 5000) : null,
    color,
  }
}

function idFromPath(req: Request): string | null {
  const match = new URL(req.url).pathname.match(/\/api\/trips\/([^/]+)$/)
  return match ? decodeURIComponent(match[1]!) : null
}

export default handler(async (req: Request) => {
  const denied = await requireAuth(req)
  if (denied) return denied

  const db = getDb()
  const id = idFromPath(req)

  try {
    switch (req.method) {
      case 'GET':
        return json({ trips: await db.select().from(schema.trips).orderBy(asc(schema.trips.startDate)) })

      case 'POST': {
        const values = parse(await readJson<TripBody>(req))
        const tripId = newId('trp')
        await db.insert(schema.trips).values({ id: tripId, ...values })
        return json({ trip: { id: tripId, ...values } }, { status: 201 })
      }

      case 'PATCH': {
        if (!id) return fail(400, 'missing_id', 'PATCH /api/trips/:id')
        const values = parse(await readJson<TripBody>(req))
        const result = await db
          .update(schema.trips)
          .set({ ...values, updatedAt: Math.floor(Date.now() / 1000) })
          .where(eq(schema.trips.id, id))
        if (!Number(result.rowsAffected ?? 0)) return fail(404, 'not_found')
        return json({ trip: { id, ...values } })
      }

      case 'DELETE': {
        if (!id) return fail(400, 'missing_id', 'DELETE /api/trips/:id')
        // visits.trip_id is ON DELETE SET NULL, so the entries survive and
        // simply become ungrouped rather than vanishing with the trip.
        const result = await db.delete(schema.trips).where(eq(schema.trips.id, id))
        if (!Number(result.rowsAffected ?? 0)) return fail(404, 'not_found')
        return json({ deleted: id })
      }

      default:
        return methodNotAllowed(['GET', 'POST', 'PATCH', 'DELETE'])
    }
  } catch (err) {
    if (err instanceof ValidationError) return fail(422, 'invalid_input', err.message)
    throw err
  }
})

export const config: Config = { path: ['/api/trips', '/api/trips/:id'] }
