import type { Config } from '@netlify/functions'
import { getStore } from '@netlify/blobs'
import { eq } from 'drizzle-orm'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { clientIp, fail, handler, json, methodNotAllowed } from '../lib/http.ts'
import { rateLimit } from '../lib/rateLimit.ts'
import { newId } from '../lib/ids.ts'

/**
 * Your own photo for a place.
 *
 * Until now every photo in the diary was a *pointer* — a Wikimedia URL, a link you
 * pasted, a file you dropped into `public/photos/`. That is fine for the Taj Mahal
 * and useless for the picture you actually took, which is the one worth keeping.
 *
 * Bytes go to Netlify Blobs (on the free plan, no card) and the place row stores a
 * path back through `/api/photo/file`. The image is never inlined into the atlas
 * payload, so adding photos cannot slow the globe down.
 *
 * The body is the raw file, not multipart. A browser can post a `File` directly and
 * the `Content-Type` header carries the format, which removes an entire multipart
 * parser and its edge cases from the trust boundary.
 */

/** What a browser can display everywhere, mapped to the extension we store. */
const ALLOWED: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
}

/**
 * 8 MB. Comfortably holds a phone photo at full resolution, and small enough that
 * a runaway upload cannot exhaust the function's memory — the whole body is read
 * into an ArrayBuffer, so this cap is a real ceiling, not a courtesy.
 */
const MAX_BYTES = 8 * 1024 * 1024

const STORE = 'place-photos'

export default handler(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'DELETE') return methodNotAllowed(['POST', 'DELETE'])

  const denied = await requireAuth(req)
  if (denied) return denied

  const url = new URL(req.url)
  const placeId = url.searchParams.get('placeId')
  if (!placeId) return fail(422, 'invalid_input', 'Pass ?placeId=')

  const db = getDb()
  const [place] = await db
    .select()
    .from(schema.places)
    .where(eq(schema.places.id, placeId))
    .limit(1)
  if (!place) return fail(404, 'not_found', 'No such place')

  const store = getStore(STORE)

  /** Removes the previous upload, so replacing a photo does not leak the old one. */
  async function dropExisting() {
    if (place!.photoSource !== 'upload' || !place!.photoUrl) return
    const key = new URL(place!.photoUrl, 'http://x').searchParams.get('key')
    if (key) await store.delete(key).catch(() => {})
  }

  // --- remove the photo entirely -------------------------------------------
  if (req.method === 'DELETE') {
    await dropExisting()
    await db
      .update(schema.places)
      .set({ photoUrl: null, photoAttribution: null, photoSource: null })
      .where(eq(schema.places.id, placeId))
    return json({ ok: true, photoUrl: null })
  }

  const verdict = await rateLimit({
    bucket: 'photo-upload',
    key: clientIp(req),
    limit: 30,
    windowSeconds: 300,
  })
  if (!verdict.allowed) {
    return json(
      { error: 'rate_limited', retryAfter: verdict.retryAfter },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfter) } },
    )
  }

  const contentType = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  const ext = ALLOWED[contentType]
  if (!ext) {
    return fail(
      415,
      'unsupported_type',
      `Send a JPEG, PNG, WebP, AVIF or GIF. Got "${contentType || 'nothing'}".`,
    )
  }

  // Trust the declared length only as an early exit; the real check is the body.
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_BYTES) {
    return fail(413, 'too_large', `That image is over ${MAX_BYTES / 1024 / 1024}MB.`)
  }

  // Kept as an ArrayBuffer for the store, with a view over it for the signature
  // check — Blobs takes the buffer, not a typed array.
  const buffer = await req.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  if (!bytes.byteLength) return fail(422, 'empty', 'That file was empty.')
  if (bytes.byteLength > MAX_BYTES) {
    return fail(413, 'too_large', `That image is over ${MAX_BYTES / 1024 / 1024}MB.`)
  }
  if (!looksLikeImage(bytes, contentType)) {
    return fail(
      415,
      'not_an_image',
      'That file does not look like the image type it claims to be.',
    )
  }

  await dropExisting()

  // A fresh random key per upload rather than one keyed on the place: a replaced
  // photo then cannot be served from a CDN or browser cache under the old URL.
  const key = `${placeId}/${newId('img')}.${ext}`
  await store.set(key, buffer, { metadata: { contentType, placeId } })

  const photoUrl = `/api/photo/file?key=${encodeURIComponent(key)}`
  await db
    .update(schema.places)
    .set({ photoUrl, photoAttribution: null, photoSource: 'upload' })
    .where(eq(schema.places.id, placeId))

  return json({ ok: true, photoUrl, bytes: bytes.byteLength }, { status: 201 })
})

/**
 * Checks the file's magic bytes against its declared type.
 *
 * A `Content-Type` header is a claim by the client, and this endpoint's output is
 * served back to browsers. Verifying the signature stops an HTML or SVG payload
 * being stored as `image/png` and later served from our own origin, which is the
 * shape of a stored-XSS. Not a full decoder — just the header every one of these
 * formats is required to start with.
 */
function looksLikeImage(bytes: Uint8Array, contentType: string): boolean {
  const at = (i: number) => bytes[i] ?? -1
  const ascii = (offset: number, text: string) =>
    [...text].every((c, i) => at(offset + i) === c.charCodeAt(0))

  switch (contentType) {
    case 'image/jpeg':
      return at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff
    case 'image/png':
      return at(0) === 0x89 && ascii(1, 'PNG')
    case 'image/gif':
      return ascii(0, 'GIF8')
    // Both are ISO-BMFF: a length, then 'ftyp', then the brand.
    case 'image/webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP')
    case 'image/avif':
      return ascii(4, 'ftyp')
    default:
      return false
  }
}

export const config: Config = { path: '/api/photo/upload' }
