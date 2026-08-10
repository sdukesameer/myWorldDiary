import type { Config } from '@netlify/functions'
import { eq } from 'drizzle-orm'
import type { PinIcon } from '../../shared/types.ts'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { newId } from '../lib/ids.ts'
import { ValidationError } from '../lib/validate.ts'

const ICONS: PinIcon[] = ['home', 'work', 'star', 'heart', 'pin']

interface PinBody {
  label?: unknown
  icon?: unknown
  lat?: unknown
  lng?: unknown
  cityName?: unknown
  countryCode?: unknown
  countryName?: unknown
  isHome?: unknown
}

function parse(body: PinBody | null) {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON object')

  const label = typeof body.label === 'string' ? body.label.trim() : ''
  if (!label) throw new ValidationError('label is required')
  if (label.length > 60) throw new ValidationError('label is too long (max 60)')

  const icon = (body.icon ?? 'pin') as PinIcon
  if (!ICONS.includes(icon)) throw new ValidationError(`icon must be one of ${ICONS.join(', ')}`)

  const lat = Number(body.lat)
  const lng = Number(body.lng)
  if (!Number.isFinite(lat) || Math.abs(lat) > 90) throw new ValidationError('lat is out of range')
  if (!Number.isFinite(lng) || Math.abs(lng) > 180) throw new ValidationError('lng is out of range')

  const text = (value: unknown, max: number) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null

  return {
    label,
    icon,
    lat,
    lng,
    cityName: text(body.cityName, 120),
    countryCode: text(body.countryCode, 2)?.toUpperCase() ?? null,
    countryName: text(body.countryName, 100),
    isHome: body.isHome === true,
  }
}

type Route = { kind: 'collection' } | { kind: 'item'; id: string } | { kind: 'unknown' }

function routeOf(req: Request): Route {
  const { pathname } = new URL(req.url)
  if (/\/api\/pins\/?$/.test(pathname)) return { kind: 'collection' }
  const match = pathname.match(/\/api\/pins\/([^/]+)\/?$/)
  return match ? { kind: 'item', id: decodeURIComponent(match[1]!) } : { kind: 'unknown' }
}

/**
 * Your own named places: home, the office, wherever you keep going back to.
 *
 * These are not visits. They carry no date, never join a journey and never count
 * toward the diary's totals — they exist to be a fixed origin for distances and to
 * carry your own name for somewhere instead of the geocoder's.
 *
 * Setting one as home clears the flag on the others in the same request, so there
 * is never a moment where two rows both claim to be home.
 */
export default handler(async (req: Request) => {
  const denied = await requireAuth(req)
  if (denied) return denied

  const db = getDb()
  const route = routeOf(req)
  if (route.kind === 'unknown') return fail(404, 'not_found')

  try {
    switch (req.method) {
      case 'GET':
        return json({ pins: await db.select().from(schema.pins) })

      case 'POST': {
        if (route.kind === 'item') return methodNotAllowed(['PATCH', 'DELETE'])
        const values = parse(await readJson<PinBody>(req))
        const id = newId('pin')
        if (values.isHome) await db.update(schema.pins).set({ isHome: false })
        await db.insert(schema.pins).values({ id, ...values })
        const [created] = await db.select().from(schema.pins).where(eq(schema.pins.id, id)).limit(1)
        return json({ pin: created }, { status: 201 })
      }

      case 'PATCH': {
        if (route.kind !== 'item') return fail(400, 'missing_id', 'PATCH /api/pins/:id')
        const values = parse(await readJson<PinBody>(req))
        if (values.isHome) await db.update(schema.pins).set({ isHome: false })
        const result = await db
          .update(schema.pins)
          .set({ ...values, updatedAt: Math.floor(Date.now() / 1000) })
          .where(eq(schema.pins.id, route.id))
        if (!Number(result.rowsAffected ?? 0)) return fail(404, 'not_found')
        const [updated] = await db
          .select()
          .from(schema.pins)
          .where(eq(schema.pins.id, route.id))
          .limit(1)
        return json({ pin: updated })
      }

      case 'DELETE': {
        if (route.kind !== 'item') return fail(400, 'missing_id', 'DELETE /api/pins/:id')
        const result = await db.delete(schema.pins).where(eq(schema.pins.id, route.id))
        if (!Number(result.rowsAffected ?? 0)) return fail(404, 'not_found')
        return json({ deleted: route.id })
      }

      default:
        return methodNotAllowed(['GET', 'POST', 'PATCH', 'DELETE'])
    }
  } catch (err) {
    if (err instanceof ValidationError) return fail(422, 'invalid_input', err.message)
    throw err
  }
})

export const config: Config = { path: ['/api/pins', '/api/pins/:id'] }
