import type { Config } from '@netlify/functions'
import { getStore } from '@netlify/blobs'
import { requireReadAccess } from '../lib/auth.ts'
import { fail, handler, methodNotAllowed } from '../lib/http.ts'

/**
 * Serves an uploaded photo back.
 *
 * `requireReadAccess`, not `requireAuth`: in public mode a visitor can see the
 * diary, and a diary whose every photo is a broken image is not the thing that was
 * shared. It is the same gate `/api/atlas` uses, so a photo is exactly as visible
 * as the entry that points at it — never more.
 *
 * Only keys that look like the ones the uploader writes are accepted. The store is
 * flat and `get` cannot traverse out of it, but rejecting anything unexpected keeps
 * this endpoint from being a general-purpose reader of our blob storage.
 */

const STORE = 'place-photos'

/** `<placeId>/<imageId>.<ext>` — exactly what photo-upload writes. */
const KEY = /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}\.(jpg|png|webp|avif|gif)$/

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
}

export default handler(async (req: Request) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(['GET', 'HEAD'])

  const denied = await requireReadAccess(req)
  if (denied) return denied

  const key = new URL(req.url).searchParams.get('key')
  if (!key || !KEY.test(key)) return fail(400, 'bad_key', 'Not a photo key')

  const store = getStore(STORE)
  const blob = await store.get(key, { type: 'arrayBuffer' })
  if (!blob) return fail(404, 'not_found', 'No such photo')

  const ext = key.slice(key.lastIndexOf('.') + 1)

  return new Response(blob, {
    headers: {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      // The key is random and a replacement gets a new one, so a stored photo is
      // immutable and can be cached hard. `private` because in passcode mode this
      // response is behind a session cookie and must not land in a shared cache.
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      // Defence in depth behind the magic-byte check in photo-upload: even if
      // something that is not an image were ever stored, opening this URL
      // directly runs no script and can reach nothing on this origin.
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'Content-Disposition': 'inline',
    },
  })
})

export const config: Config = { path: '/api/photo/file' }
