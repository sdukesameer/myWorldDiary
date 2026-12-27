import { and, eq, notInArray } from 'drizzle-orm'
import type { Db } from './db.ts'
import { schema } from './db.ts'
import { newId, roundCoord } from './ids.ts'
import { deleteUnusedUploads, uploadKey } from './photoStore.ts'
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
  photoAuto?: boolean
  photoAsked?: boolean
}

type SavedPhoto = Pick<typeof schema.places.$inferSelect, 'photoUrl' | 'photoSource'>

/** Where the lookup's own photos live. Older rows have those stored as `manual`. */
const FOUND_PHOTO = /^https:\/\/(upload\.wikimedia|tile\.openstreetmap)\.org\//

/**
 * The photo fields to write for this input, or null to leave the row's photo alone.
 *
 * An automatic photo only ever fills a gap, unless you asked for it, and even then it
 * leaves an upload or a pasted link alone, and a map tile replaces nothing. The form
 * sends one with every save, and letting it win would swap out, and so delete, the
 * photo you uploaded.
 */
function photoChange(input: PlaceInput, saved?: SavedPhoto) {
  if (!input.photoUrl || input.photoUrl === saved?.photoUrl) return null
  const found = input.photoUrl.startsWith('https://tile.openstreetmap.org/') ? 'staticmap' : 'wikimedia'
  if (input.photoAuto) {
    const pasted = saved?.photoSource === 'manual' && !FOUND_PHOTO.test(saved.photoUrl ?? '')
    const kept = input.photoAsked
      ? saved?.photoUrl && (pasted || uploadKey(saved.photoUrl) || found === 'staticmap')
      : saved?.photoUrl || saved?.photoSource === 'none'
    if (kept) return null
  }
  return {
    photoUrl: input.photoUrl,
    photoSource: input.photoAuto ? (found as 'staticmap' | 'wikimedia') : ('manual' as const),
    photoAttribution: null,
    photoFetchedAt: Math.floor(Date.now() / 1000),
  }
}

/**
 * Which of two merged places the photo comes from.
 *
 * One you chose, by upload or by link, beats anything found for you. After that the
 * kept place's photo stays, or its lack of one if you removed it.
 */
export function photoAfterMerge<T extends SavedPhoto>(keep: T, drop: T): T {
  const chosen = (p: T) => Boolean(p.photoUrl) && (p.photoSource === 'upload' || p.photoSource === 'manual')
  if (chosen(keep)) return keep
  if (chosen(drop)) return drop
  return keep.photoUrl || keep.photoSource === 'none' ? keep : drop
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
      .select({
        id: schema.places.id,
        name: schema.places.name,
        photoUrl: schema.places.photoUrl,
        photoSource: schema.places.photoSource,
      })
      .from(schema.places)
      .where(eq(schema.places.id, input.id))
      .limit(1)
    if (existing) {
      // The entry form lets you rename a place and change its photo link.
      const newPhoto = photoChange(input, existing)
      if (newPhoto || input.name !== existing.name) {
        await db
          .update(schema.places)
          .set({
            name: input.name,
            updatedAt: Math.floor(Date.now() / 1000),
            ...newPhoto,
          })
          .where(eq(schema.places.id, existing.id))
        if (newPhoto) await deleteUnusedUploads(db, [existing.photoUrl])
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
    .select({ id: schema.places.id, photoUrl: schema.places.photoUrl, photoSource: schema.places.photoSource })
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
    const newPhoto = photoChange(input, match)
    if (newPhoto) {
      await db
        .update(schema.places)
        .set({ ...newPhoto, updatedAt: Math.floor(Date.now() / 1000) })
        .where(eq(schema.places.id, match.id))
      await deleteUnusedUploads(db, [match.photoUrl])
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
    ...photoChange(input),
  })

  return id
}

/** Deletes places that no visit and no wishlist entry references any more, and their uploaded photos. */
export async function pruneOrphanPlaces(db: Db): Promise<number> {
  const gone = await db
    .delete(schema.places)
    .where(
      and(
        notInArray(schema.places.id, db.select({ id: schema.visits.placeId }).from(schema.visits)),
        notInArray(schema.places.id, db.select({ id: schema.wishlist.placeId }).from(schema.wishlist)),
      ),
    )
    .returning({ photoUrl: schema.places.photoUrl })
  await deleteUnusedUploads(db, gone.map((p) => p.photoUrl))
  return gone.length
}
