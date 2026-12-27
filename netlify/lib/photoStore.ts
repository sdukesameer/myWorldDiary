import { getStore } from '@netlify/blobs'
import { like } from 'drizzle-orm'
import type { Db } from './db.ts'
import { schema } from './db.ts'

const FILE_ROUTE = '/api/photo/file'

/** `<placeId>/<imageId>.<ext>`: exactly what photo-upload writes. */
export const PHOTO_KEY = /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}\.(jpg|png|webp|avif|gif)$/

export const photoStore = () => getStore('place-photos')

export const uploadUrl = (key: string) => `${FILE_ROUTE}?key=${encodeURIComponent(key)}`

/**
 * The stored file a photo URL points at, or null for a link to somewhere else.
 *
 * Any host counts, because an image address copied out of the browser is absolute.
 */
export function uploadKey(url: string | null | undefined): string | null {
  if (!url?.includes(FILE_ROUTE) || !URL.canParse(url, 'http://x')) return null
  const { pathname, searchParams } = new URL(url, 'http://x')
  const key = pathname === FILE_ROUTE ? searchParams.get('key') : null
  return key && PHOTO_KEY.test(key) ? key : null
}

/**
 * Deletes the uploaded files behind these URLs, except any a place still shows.
 *
 * Call it after the row has changed. A failure only leaves an unused file behind,
 * so it is logged and never fails the edit that triggered it.
 */
export async function deleteUnusedUploads(db: Db, urls: (string | null | undefined)[]): Promise<void> {
  const keys = new Set(urls.map(uploadKey).filter((k): k is string => k !== null))
  if (!keys.size) return
  try {
    const inUse = await db
      .select({ url: schema.places.photoUrl })
      .from(schema.places)
      .where(like(schema.places.photoUrl, `%${FILE_ROUTE}?%`))
    for (const row of inUse) keys.delete(uploadKey(row.url) ?? '')

    const store = photoStore()
    await Promise.all([...keys].map((key) => store.delete(key)))
  } catch (err) {
    console.warn('[photos] could not delete an unused upload', err)
  }
}
