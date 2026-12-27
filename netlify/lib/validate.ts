import type { DatePrecision, PlaceKind, VisitInput } from '../../shared/types.ts'

export class ValidationError extends Error {}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const PLACE_KINDS: PlaceKind[] = ['country', 'city', 'spot']
const PRECISIONS: DatePrecision[] = ['day', 'month', 'year']

function str(value: unknown, field: string, max = 500): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ValidationError(`${field} is required`)
  }
  if (value.length > max) throw new ValidationError(`${field} is too long (max ${max})`)
  return value.trim()
}

function optionalStr(value: unknown, field: string, max = 5000): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text`)
  if (value.length > max) throw new ValidationError(`${field} is too long (max ${max})`)
  return value.trim() || null
}

function coord(value: unknown, field: string, limit: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || Math.abs(n) > limit) {
    throw new ValidationError(`${field} must be a number between -${limit} and ${limit}`)
  }
  return n
}

function isoDate(value: unknown, field: string): string {
  const s = str(value, field, 10)
  if (!ISO_DATE.test(s)) throw new ValidationError(`${field} must look like YYYY-MM-DD`)
  const parsed = new Date(`${s}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) throw new ValidationError(`${field} is not a real date`)
  return s
}

/**
 * Validates the `place` half of a payload.
 *
 * Split out because a wishlist entry is a place with no date, rating or notes —
 * and there must be exactly one definition of what a valid place is, or the
 * wishlist becomes a way to write coordinates the visit endpoint would reject.
 */
export function parsePlaceInput(rawPlace: unknown): VisitInput['place'] {
  if (!rawPlace || typeof rawPlace !== 'object') throw new ValidationError('place is required')
  const p = rawPlace as Record<string, unknown>

  const kind = (p.kind ?? 'spot') as PlaceKind
  if (!PLACE_KINDS.includes(kind)) throw new ValidationError('place.kind is invalid')

  const photoUrl = optionalStr(p.photoUrl, 'place.photoUrl', 2000)
  if (photoUrl && !/^(https:\/\/|\/photos\/|\/api\/photo\/file\?key=)/.test(photoUrl)) {
    // The last form is a photo you uploaded: the entry form sends a place's
    // current photo back with every save, so refusing it made every entry at that
    // place impossible to edit or add to.
    // Blocks javascript: and data: URLs from ever reaching an <img src>, and
    // keeps http:// out so a photo can never downgrade the page to mixed content.
    throw new ValidationError('Photo URL must start with https:// or /photos/')
  }

  return {
    id: optionalStr(p.id, 'place.id', 64) ?? undefined,
    name: str(p.name, 'place.name', 200),
    kind,
    lat: coord(p.lat, 'place.lat', 90),
    lng: coord(p.lng, 'place.lng', 180),
    countryCode: optionalStr(p.countryCode, 'place.countryCode', 2),
    countryName: optionalStr(p.countryName, 'place.countryName', 100),
    cityName: optionalStr(p.cityName, 'place.cityName', 120),
    osmId: optionalStr(p.osmId, 'place.osmId', 64),
    photoUrl,
    photoAuto: p.photoAuto === true,
    photoAsked: p.photoAsked === true,
  }
}

/**
 * Validates a diary entry coming from the UI.
 *
 * Everything reaching the database goes through here — the passcode gate stops
 * strangers, but it does not stop a malformed payload from a stale client tab
 * writing rows that later break the globe's rendering.
 */
export function parseVisitInput(body: unknown): VisitInput {
  if (!body || typeof body !== 'object') throw new ValidationError('Expected a JSON object')
  const b = body as Record<string, unknown>

  const place = parsePlaceInput(b.place)

  const precision = (b.precision ?? 'day') as DatePrecision
  if (!PRECISIONS.includes(precision)) throw new ValidationError('precision is invalid')

  const visitedOn = isoDate(b.visitedOn, 'visitedOn')
  const endedOn = b.endedOn ? isoDate(b.endedOn, 'endedOn') : null
  if (endedOn && endedOn < visitedOn) {
    throw new ValidationError('endedOn cannot be before visitedOn')
  }

  let rating: number | null = null
  if (b.rating !== undefined && b.rating !== null && b.rating !== '') {
    const n = Number(b.rating)
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      throw new ValidationError('rating must be a whole number from 1 to 5')
    }
    rating = n
  }

  let tags: string[] = []
  if (Array.isArray(b.tags)) {
    tags = b.tags
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 20)
    tags = [...new Set(tags)]
  }

  return {
    place,
    visitedOn,
    endedOn,
    precision,
    title: optionalStr(b.title, 'title', 200),
    notes: optionalStr(b.notes, 'notes', 10000),
    rating,
    tags,
    tripId: optionalStr(b.tripId, 'tripId', 64),
  }
}
