import type { Config } from '@netlify/functions'
import { asc } from 'drizzle-orm'
import type { AtlasPayload } from '../../shared/types.ts'
import { isAuthenticated, requireReadAccess } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { handler, json, methodNotAllowed } from '../lib/http.ts'

/**
 * The whole diary in one response.
 *
 * Even a lifetime of travel is only a few hundred KB, so the client fetches
 * this once and then does all zooming, tier switching, filtering and timeline
 * scrubbing locally. That is what keeps the globe responsive on a phone over
 * mobile data — panning never touches the network.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'GET') return methodNotAllowed(['GET'])

  // The only endpoint that opens up when the diary is published. Writes, the
  // geocoder and the photo resolver all keep the stronger gate.
  const denied = await requireReadAccess(req)
  if (denied) return denied

  // A visitor in PUBLIC_READ mode sees the diary but not your named pins: those
  // are home, the office — exact coordinates of where you live and work, which a
  // published travel map has no reason to hand to strangers.
  const isOwner = await isAuthenticated(req)

  const db = getDb()

  const [places, visits, trips, wishes, pins] = await Promise.all([
    db.select().from(schema.places),
    db.select().from(schema.visits).orderBy(asc(schema.visits.visitedOn)),
    db.select().from(schema.trips).orderBy(asc(schema.trips.startDate)),
    db.select().from(schema.wishlist),
    isOwner ? db.select().from(schema.pins) : Promise.resolve([]),
  ])

  const payload: AtlasPayload = {
    places: places.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      parentId: p.parentId,
      lat: p.lat,
      lng: p.lng,
      countryCode: p.countryCode,
      countryName: p.countryName,
      cityName: p.cityName,
      photoUrl: p.photoUrl,
      photoAttribution: p.photoAttribution,
      photoSource: p.photoSource ?? null,
    })),
    visits: visits.map((v) => ({
      id: v.id,
      placeId: v.placeId,
      tripId: v.tripId,
      visitedOn: v.visitedOn,
      endedOn: v.endedOn,
      precision: v.precision,
      title: v.title,
      notes: v.notes,
      rating: v.rating,
      tags: v.tags ?? [],
      source: v.source,
    })),
    trips: trips.map((t) => ({
      id: t.id,
      title: t.title,
      startDate: t.startDate,
      endDate: t.endDate,
      notes: t.notes,
      color: t.color,
    })),
    wishes: wishes.map((w) => ({
      id: w.id,
      placeId: w.placeId,
      note: w.note,
      createdAt: w.createdAt,
    })),
    pins: pins.map((p) => ({
      id: p.id,
      label: p.label,
      icon: p.icon,
      lat: p.lat,
      lng: p.lng,
      cityName: p.cityName,
      countryCode: p.countryCode,
      countryName: p.countryName,
      isHome: p.isHome,
    })),
    generatedAt: Date.now(),
  }

  return json(payload)
})

export const config: Config = { path: '/api/atlas' }
