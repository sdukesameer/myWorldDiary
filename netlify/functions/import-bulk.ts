import type { Config } from '@netlify/functions'
import { eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { newId } from '../lib/ids.ts'
import { pruneOrphanPlaces, upsertPlace } from '../lib/places.ts'
import { ValidationError, parseVisitInput } from '../lib/validate.ts'

/**
 * One row of the spreadsheet, as the review screen finally approved it.
 *
 * `rowId` is the client's own identifier for the row and is echoed back
 * untouched. Without it the per-row outcome could only be matched by array
 * position, which breaks the moment the user removes a row before importing —
 * exactly the thing the review screen is for.
 */
interface BulkEntry {
  rowId?: unknown
  name?: unknown
  lat?: unknown
  lng?: unknown
  visitedOn?: unknown
  endedOn?: unknown
  precision?: unknown
  title?: unknown
  notes?: unknown
  rating?: unknown
  tags?: unknown
  tripId?: unknown
  cityName?: unknown
  countryName?: unknown
  countryCode?: unknown
}

export interface BulkResult {
  rowId: string
  ok: boolean
  visitId?: string
  placeId?: string
  error?: string
}

/**
 * Matches the Takeout importer's ceiling. Each entry costs a place lookup plus
 * an insert, and the function has a wall-clock budget — a sheet larger than
 * this should be split rather than time out halfway with no report.
 */
const MAX_ENTRIES = 2000

/**
 * Bulk-creates diary entries from the reviewed CSV import.
 *
 * Every row is written independently and reported on independently: one bad row
 * must not cost you the other four hundred. That is the opposite of a
 * transaction, and deliberately so — the review screen has already shown you
 * each row, so the useful failure mode here is "396 in, 4 to fix", not "nothing
 * happened, work out why".
 *
 * Validation goes through the same `parseVisitInput` the single-entry form uses,
 * so a CSV cannot write anything the UI could not — including the https-only
 * rule on photo URLs and the coordinate bounds.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'DELETE') return methodNotAllowed(['POST', 'DELETE'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const db = getDb()

  // Undo: remove every row a CSV import ever created.
  if (req.method === 'DELETE') {
    const result = await db.delete(schema.visits).where(eq(schema.visits.source, 'csv'))
    const places = await pruneOrphanPlaces(db)
    return json({ deletedVisits: Number(result.rowsAffected ?? 0), deletedPlaces: places })
  }

  const body = await readJson<{ entries?: BulkEntry[] }>(req)
  const entries = body?.entries
  if (!Array.isArray(entries) || entries.length === 0) {
    return fail(422, 'invalid_input', 'Send { entries: [...] }')
  }
  if (entries.length > MAX_ENTRIES) {
    return fail(422, 'too_many', `Import at most ${MAX_ENTRIES} rows at a time`)
  }

  const results: BulkResult[] = []

  for (const [i, entry] of entries.entries()) {
    const rowId = typeof entry.rowId === 'string' && entry.rowId ? entry.rowId : `row-${i}`

    try {
      // Reshaped into the same payload the add-place form sends, so there is
      // exactly one definition of a valid diary entry in the codebase.
      const input = parseVisitInput({
        place: {
          name: entry.name,
          kind: 'spot',
          lat: entry.lat,
          lng: entry.lng,
          countryCode: entry.countryCode,
          countryName: entry.countryName,
          cityName: entry.cityName,
        },
        visitedOn: entry.visitedOn,
        endedOn: entry.endedOn,
        precision: entry.precision ?? 'day',
        title: entry.title,
        notes: entry.notes,
        rating: entry.rating,
        tags: Array.isArray(entry.tags) ? entry.tags : [],
        tripId: entry.tripId,
      })

      const placeId = await upsertPlace(db, input.place)
      const visitId = newId('vst')

      await db.insert(schema.visits).values({
        id: visitId,
        placeId,
        tripId: input.tripId ?? null,
        visitedOn: input.visitedOn,
        endedOn: input.endedOn ?? null,
        precision: input.precision,
        title: input.title ?? null,
        notes: input.notes ?? null,
        rating: input.rating ?? null,
        tags: input.tags ?? [],
        source: 'csv',
      })

      results.push({ rowId, ok: true, visitId, placeId })
    } catch (err) {
      results.push({
        rowId,
        ok: false,
        error:
          err instanceof ValidationError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Could not save this row',
      })
    }
  }

  const created = results.filter((r) => r.ok).length
  return json({ created, failed: results.length - created, results }, { status: 201 })
})

export const config: Config = { path: '/api/import/bulk' }
