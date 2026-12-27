import { and, eq } from 'drizzle-orm'
import type { Db } from './db.ts'
import { schema } from './db.ts'
import { newId, roundCoord } from './ids.ts'
import type { PlaceKind } from '../../shared/types.ts'

export interface PlaceInput {
  id?: string
  name: string
  kind: PlaceKind
  lat: number
  lng: number
  countryCode?: string | null
  countryName?: string | null
  cityName?: string | null
  osmId?: string | null
  photoUrl?: string | null
}

/**
 * Find-or-create a place.
 *
 * Country and city *bubbles* on the globe are not stored as rows — they are
 * derived on the client by grouping these places by `countryCode`, or by distance
 * to a real city (src/lib/cityGroups.ts), and averaging their coordinates (see
 * src/lib/atlas.ts). That keeps the table
 * to only places you actually went, and means each aggregate dot sits at the
 * true centre of your visits rather than at some arbitrary national centroid.
 */
export async function upsertPlace(db: Db, input: PlaceInput): Promise<string> {
  if (input.id) {
    const [existing] = await db
      .select({ id: schema.places.id, name: schema.places.name, photoUrl: schema.places.photoUrl })
      .from(schema.places)
      .where(eq(schema.places.id, input.id))
      .limit(1)
    if (existing) {
      // The entry form lets you rename a place and change its photo link.
      const newPhoto = input.photoUrl && input.photoUrl !== existing.photoUrl ? input.photoUrl : null
      if (newPhoto || input.name !== existing.name) {
        const now = Math.floor(Date.now() / 1000)
        await db
          .update(schema.places)
          .set({
            name: input.name,
            updatedAt: now,
            ...(newPhoto && { photoUrl: newPhoto, photoSource: 'manual' as const, photoAttribution: null, photoFetchedAt: now }),
          })
          .where(eq(schema.places.id, existing.id))
      }
      return existing.id
    }
  }

  // Coordinates are rounded to ~11m first: two geocoder lookups of the same
  // landmark rarely agree to the full float, which would otherwise create a
  // duplicate "Jantar Mantar" every time you added a visit there.
  const lat = roundCoord(input.lat)
  const lng = roundCoord(input.lng)

  const [match] = await db
    .select({ id: schema.places.id })
    .from(schema.places)
    .where(
      and(
        eq(schema.places.kind, input.kind),
        eq(schema.places.name, input.name),
        eq(schema.places.lat, lat),
        eq(schema.places.lng, lng),
      ),
    )
    .limit(1)

  if (match) {
    if (input.photoUrl) {
      await db
        .update(schema.places)
        .set({
          photoUrl: input.photoUrl,
          photoSource: 'manual',
          photoFetchedAt: Math.floor(Date.now() / 1000),
          updatedAt: Math.floor(Date.now() / 1000),
        })
        .where(eq(schema.places.id, match.id))
    }
    return match.id
  }

  const id = newId('plc')
  await db.insert(schema.places).values({
    id,
    name: input.name,
    kind: input.kind,
    lat,
    lng,
    countryCode: input.countryCode?.toUpperCase() ?? null,
    countryName: input.countryName ?? null,
    cityName: input.cityName ?? null,
    osmId: input.osmId ?? null,
    photoUrl: input.photoUrl ?? null,
    photoSource: input.photoUrl ? 'manual' : null,
    photoFetchedAt: input.photoUrl ? Math.floor(Date.now() / 1000) : null,
  })

  return id
}

/** Deletes places that no visit and no wishlist entry references any more. */
export async function pruneOrphanPlaces(db: Db): Promise<number> {
  const result = await db.run(`
    DELETE FROM places
    WHERE id NOT IN (SELECT DISTINCT place_id FROM visits)
      AND id NOT IN (SELECT DISTINCT place_id FROM wishlist)
  `)
  return Number(result.rowsAffected ?? 0)
}
