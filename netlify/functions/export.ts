import type { Config } from '@netlify/functions'
import { asc } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { handler, json, methodNotAllowed } from '../lib/http.ts'

/**
 * Full backup. Your life's travel history should never be locked inside a
 * hosted database you don't control — this round-trips through /api/import.
 *
 * ?format=geojson gives a file you can drop straight into any GIS tool,
 * Google Earth or another mapping app.
 */
export default handler(async (req: Request) => {
  if (req.method !== 'GET') return methodNotAllowed(['GET'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const db = getDb()
  const [places, visits, trips, wishlist, pins] = await Promise.all([
    db.select().from(schema.places).orderBy(asc(schema.places.name)),
    db.select().from(schema.visits).orderBy(asc(schema.visits.visitedOn)),
    db.select().from(schema.trips).orderBy(asc(schema.trips.startDate)),
    db.select().from(schema.wishlist),
    db.select().from(schema.pins),
  ])

  const stamp = new Date().toISOString().slice(0, 10)
  const format = new URL(req.url).searchParams.get('format')

  if (format === 'geojson') {
    const byPlace = new Map(places.map((p) => [p.id, p]))
    const features = visits.flatMap((v) => {
      const place = byPlace.get(v.placeId)
      if (!place) return []
      return [
        {
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [place.lng, place.lat] },
          properties: {
            name: place.name,
            city: place.cityName,
            country: place.countryName,
            countryCode: place.countryCode,
            visitedOn: v.visitedOn,
            endedOn: v.endedOn,
            precision: v.precision,
            title: v.title,
            notes: v.notes,
            rating: v.rating,
            tags: v.tags,
            photoUrl: place.photoUrl,
          },
        },
      ]
    })

    return json(
      { type: 'FeatureCollection', features },
      {
        headers: {
          'Content-Disposition': `attachment; filename="myworlddiary-${stamp}.geojson"`,
        },
      },
    )
  }

  // Each version only *adds* an array, so every older backup still restores:
  //   1 → places, visits, trips
  //   2 → + wishlist
  //   3 → + pins
  return json(
    { version: 3, exportedAt: new Date().toISOString(), places, visits, trips, wishlist, pins },
    {
      headers: {
        'Content-Disposition': `attachment; filename="myworlddiary-${stamp}.json"`,
      },
    },
  )
})

export const config: Config = { path: '/api/export' }
