import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'diary-'))
const url = `file:${join(dir, 'test.db')}`
vi.mock('../env.ts', () => ({ env: { databaseUrl: url, databaseAuthToken: undefined } }))
vi.mock('../auth.ts', () => ({ requireAuth: async () => null }))
const files = new Map<string, unknown>()
vi.mock('@netlify/blobs', () => ({
  getStore: () => ({
    set: async (key: string, value: unknown) => void files.set(key, value),
    delete: async (key: string) => void files.delete(key),
    // Lags behind, as the real one may: only a strong read knows a file is gone.
    list: async () => ({ blobs: [{ key: 'lost/img_1.jpg' }, { key: 'here/img_1.jpg' }] }),
    getMetadata: async (key: string, opts?: { consistency?: string }) =>
      key.startsWith('slow') ? new Promise(() => {}) : files.has(key) || opts?.consistency !== 'strong' ? { metadata: {} } : null,
  }),
}))

const { getDb, schema } = await import('../db.ts')
const { rateLimit } = await import('../rateLimit.ts')
const { upsertPlace } = await import('../places.ts')
const restore = (await import('../../functions/import.ts')).default
const photoUpload = (await import('../../functions/photo-upload.ts')).default
const photoLookup = (await import('../../functions/photo.ts')).default
const visitsApi = (await import('../../functions/visits.ts')).default
const mergeApi = (await import('../../functions/places.ts')).default

let client: Client
beforeAll(async () => {
  client = createClient({ url })
  const folder = join(import.meta.dirname, '../../../db/migrations')
  for (const f of readdirSync(folder).filter((n) => n.endsWith('.sql')).sort()) {
    await client.executeMultiple(readFileSync(join(folder, f), 'utf8'))
  }
})
afterAll(() => {
  client.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('rateLimit', () => {
  const opts = { bucket: 'login', limit: 3, windowSeconds: 900, backoffSeconds: 900 }

  it('counts guesses sent at the same moment', async () => {
    const all = await Promise.all(Array.from({ length: 12 }, () => rateLimit({ ...opts, key: 'a' })))
    expect(all.filter((v) => v.allowed)).toHaveLength(3)
  })

  it('doubles the lockout, and starts again after the window', async () => {
    const id = 'login:b'
    const now = Math.floor(Date.now() / 1000)
    await getDb().insert(schema.rateLimits).values({ id, count: 4, resetAt: now + 500, blockedUntil: now - 1 })
    expect((await rateLimit({ ...opts, key: 'b' })).retryAfter).toBeGreaterThan(1790)
    // Asking again while blocked neither extends the lockout nor counts.
    expect((await rateLimit({ ...opts, key: 'b' })).retryAfter).toBeLessThanOrEqual(1800)
    await getDb().update(schema.rateLimits).set({ resetAt: now - 1, blockedUntil: now - 1 }).where(eq(schema.rateLimits.id, id))
    expect(await rateLimit({ ...opts, key: 'b' })).toMatchObject({ allowed: true, remaining: 2 })
  })

  it('without a backoff, blocks until the window ends', async () => {
    const o = { bucket: 'geo', key: 'c', limit: 1, windowSeconds: 60 }
    expect((await rateLimit(o)).allowed).toBe(true)
    const v = await rateLimit(o)
    expect(v.allowed).toBe(false)
    expect(v.retryAfter).toBeGreaterThan(55)
    expect(v.retryAfter).toBeLessThanOrEqual(60)
  })
})

describe('upsertPlace', () => {
  it('saves a new name or photo link on a place you already have', async () => {
    const db = getDb()
    const base = { kind: 'spot' as const, lat: 1, lng: 2 }
    const id = await upsertPlace(db, { ...base, name: 'Old', photoUrl: 'https://a.example/1.jpg' })
    await upsertPlace(db, { ...base, id, name: 'New', photoUrl: null })
    await upsertPlace(db, { ...base, id, name: 'New', photoUrl: 'https://a.example/2.jpg' })
    const [row] = await db.select().from(schema.places).where(eq(schema.places.id, id))
    expect(row).toMatchObject({ name: 'New', photoUrl: 'https://a.example/2.jpg', photoSource: 'manual' })
  })
})

describe('restoring a backup', () => {
  it('restores more rows than one batch holds, and twice changes nothing', async () => {
    const places = Array.from({ length: 250 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, kind: 'spot', lat: 1, lng: i / 10 }))
    const visits = places.map((p, i) => ({ id: `v${i}`, placeId: p.id, visitedOn: '2026-01-01', precision: 'day', tags: [] }))
    const send = () =>
      restore(
        new Request('https://x.example/api/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: 3, places, visits }) }),
      )
    for (let n = 0; n < 2; n++) {
      const res = await send()
      expect(res.status).toBe(200)
      expect(((await res.json()) as { restored: unknown }).restored).toMatchObject({ places: 250, visits: 250 })
      expect((await client.execute("SELECT count(*) AS n FROM visits WHERE id LIKE 'v%'")).rows[0]!.n).toBe(250)
    }
  })
})

describe('photos you upload or remove', () => {
  const call = (fn: typeof photoUpload, method: string, path: string, body?: string | Uint8Array<ArrayBuffer>, type = 'application/json') =>
    fn(new Request(`https://x.example${path}`, { method, body, headers: { 'content-type': type } }))
  const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
  let lng = 100
  async function addPlace(id: string, photo?: { photoUrl: string; photoSource: 'upload' | 'manual' | 'wikimedia' }) {
    await getDb().insert(schema.places).values({ id, name: id, kind: 'spot', lat: 1, lng: lng++, ...photo })
    await getDb().insert(schema.visits).values({ id: `visit-${id}`, placeId: id, visitedOn: '2026-01-01' })
  }
  async function upload(id: string) {
    const res = await call(photoUpload, 'POST', `/api/photo/upload?placeId=${id}`, jpeg(), 'image/jpeg')
    expect(res.status).toBe(201)
    return ((await res.json()) as { photoUrl: string }).photoUrl
  }
  const photoOf = async (id: string) =>
    (await getDb().select().from(schema.places).where(eq(schema.places.id, id)))[0]
  const stored = (id: string) => [...files.keys()].filter((k) => k.startsWith(`${id}/`))

  it('does not look up a photo again once you removed it', async () => {
    const lookup = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', lookup)
    await addPlace('removed')
    await upload('removed')
    await call(photoUpload, 'DELETE', '/api/photo/upload?placeId=removed')
    expect(stored('removed')).toHaveLength(0)
    const res = await call(photoLookup, 'POST', '/api/photo?placeId=removed')
    expect(((await res.json()) as { photoUrl: unknown }).photoUrl).toBeNull()
    expect(lookup).not.toHaveBeenCalled()
    // Asking for one still finds one.
    await call(photoLookup, 'POST', '/api/photo?placeId=removed&refresh=1')
    expect(lookup).toHaveBeenCalled()
    expect((await photoOf('removed'))?.photoUrl).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('keeps your own photo when a lookup is asked for', async () => {
    await addPlace('mine')
    const url = await upload('mine')
    await call(photoLookup, 'POST', '/api/photo?placeId=mine&refresh=1')
    expect(await photoOf('mine')).toMatchObject({ photoUrl: url, photoSource: 'upload' })
  })

  it('deletes the file when the photo is replaced or its place goes', async () => {
    await addPlace('gone')
    await upload('gone')
    await upload('gone')
    expect(stored('gone')).toHaveLength(1)
    await call(visitsApi, 'DELETE', '/api/visits/visit-gone')
    expect(await photoOf('gone')).toBeUndefined()
    expect(stored('gone')).toHaveLength(0)
  })

  it('an automatic photo never replaces yours, or one you removed', async () => {
    await addPlace('own')
    const own = await upload('own')
    const row = (await photoOf('own'))!
    const input = { name: 'own', kind: 'spot' as const, lat: row.lat, lng: row.lng, photoUrl: 'https://a.example/auto.jpg', photoAuto: true }
    // Picked from search again, so without an id; then from a form opened earlier.
    expect(await upsertPlace(getDb(), input)).toBe('own')
    await upsertPlace(getDb(), { ...input, id: 'own' })
    expect(await photoOf('own')).toMatchObject({ photoUrl: own, photoSource: 'upload' })
    expect(stored('own')).toHaveLength(1)

    await call(photoUpload, 'DELETE', '/api/photo/upload?placeId=own')
    await upsertPlace(getDb(), input)
    expect(await photoOf('own')).toMatchObject({ photoUrl: null, photoSource: 'none' })
  })

  it('saves a photo you asked for, but not over your upload', async () => {
    const asked = { kind: 'spot' as const, lat: 3, photoUrl: 'https://a.example/asked.jpg', photoAuto: true, photoAsked: true }
    await addPlace('asked')
    await addPlace('askedOwn')
    await call(photoUpload, 'DELETE', '/api/photo/upload?placeId=asked')
    const own = await upload('askedOwn')
    for (const id of ['asked', 'askedOwn']) await upsertPlace(getDb(), { ...asked, name: id, lat: 1, lng: (await photoOf(id))!.lng })
    expect(await photoOf('asked')).toMatchObject({ photoUrl: asked.photoUrl, photoSource: 'wikimedia' })
    expect(await photoOf('askedOwn')).toMatchObject({ photoUrl: own, photoSource: 'upload' })
  })

  it('restoring a backup drops an upload whose file is gone', async () => {
    const place = (id: string, key: string) => ({ id, name: id, kind: 'spot', lat: 2, lng: lng++, photoSource: 'upload', photoUrl: `/api/photo/file?key=${encodeURIComponent(key)}` })
    files.set('here/img_1.jpg', 1)
    const places = [place('here', 'here/img_1.jpg'), place('lost', 'lost/img_1.jpg')]
    await call(restore, 'POST', '/api/import', JSON.stringify({ version: 3, places }))
    expect((await photoOf('here'))?.photoUrl).toBe(places[0]!.photoUrl)
    expect(await photoOf('lost')).toMatchObject({ photoUrl: null, photoSource: null })
  })

  it('restores a backup when the photo store does not answer', async () => {
    const real = setTimeout
    const spy = vi.spyOn(globalThis, 'setTimeout')
    spy.mockImplementation(((fn: () => void, ms?: number) => real(fn, ms === 2000 ? 0 : ms)) as typeof setTimeout)
    const place = (id: string) => ({ id, name: id, kind: 'spot', lat: 2, lng: lng++, photoSource: 'upload', photoUrl: `/api/photo/file?key=${id}%2Fimg_1.jpg` })
    // More than one batch, so a silent file must not stop the later ones.
    const places = [...Array.from({ length: 30 }, (_, i) => place(`slow${i}`)), place('lostToo')]
    const res = await call(restore, 'POST', '/api/import', JSON.stringify({ version: 3, places }))
    spy.mockRestore()
    expect(res.status).toBe(200)
    expect((await photoOf('slow0'))?.photoUrl).toBe(places[0]!.photoUrl)
    expect((await photoOf('lostToo'))?.photoUrl).toBeNull()
  })

  it('a photo you asked for leaves a pasted link alone, and a map tile replaces nothing', async () => {
    const tile = 'https://tile.openstreetmap.org/15/1/1.png'
    const link = { photoUrl: 'https://a.example/pasted.jpg', photoSource: 'manual' as const }
    const good = { photoUrl: 'https://a.example/good.jpg', photoSource: 'wikimedia' as const }
    await addPlace('pasted', link)
    await addPlace('good', good)
    await addPlace('blank')
    // Saved by an older version, which stored what it found as if you had pasted it.
    await addPlace('oldTile', { photoUrl: tile, photoSource: 'manual' })
    await addPlace('oldFound', { photoUrl: 'https://upload.wikimedia.org/a.jpg', photoSource: 'manual' })
    const ask = async (name: string, photoUrl: string) =>
      upsertPlace(getDb(), { kind: 'spot', name, lat: 1, lng: (await photoOf(name))!.lng, photoUrl, photoAuto: true, photoAsked: true })
    await ask('pasted', 'https://a.example/asked.jpg')
    expect(await photoOf('pasted')).toMatchObject(link)
    for (const id of ['oldTile', 'oldFound']) {
      await ask(id, 'https://a.example/asked.jpg')
      expect(await photoOf(id)).toMatchObject({ photoUrl: 'https://a.example/asked.jpg', photoSource: 'wikimedia' })
    }
    await ask('good', tile)
    expect(await photoOf('good')).toMatchObject(good)
    await ask('blank', tile)
    expect(await photoOf('blank')).toMatchObject({ photoUrl: tile, photoSource: 'staticmap' })
    await ask('good', 'https://a.example/asked.jpg')
    expect((await photoOf('good'))?.photoUrl).toBe('https://a.example/asked.jpg')
  })

  it('keeps a file another place still shows', async () => {
    await addPlace('first')
    // An address copied from the browser is absolute, and still the same file.
    const photoUrl = `https://x.example${await upload('first')}`
    await addPlace('second', { photoUrl, photoSource: 'manual' })
    await call(visitsApi, 'DELETE', '/api/visits/visit-first')
    expect(stored('first')).toHaveLength(1)
  })

  it('merging keeps your upload over a photo that was found', async () => {
    await addPlace('found', { photoUrl: 'https://a.example/found.jpg', photoSource: 'wikimedia' })
    await addPlace('taken')
    const url = await upload('taken')
    await call(mergeApi, 'POST', '/api/places/merge', JSON.stringify({ keepId: 'found', dropId: 'taken' }))
    expect(await photoOf('found')).toMatchObject({ photoUrl: url, photoSource: 'upload' })
    expect(stored('taken')).toHaveLength(1)
  })

  it('merging keeps a link you pasted and a photo you removed', async () => {
    const merge = (keepId: string, dropId: string) =>
      call(mergeApi, 'POST', '/api/places/merge', JSON.stringify({ keepId, dropId }))
    const auto = { photoUrl: 'https://a.example/auto.jpg', photoSource: 'wikimedia' as const }
    const link = { photoUrl: 'https://a.example/link.jpg', photoSource: 'manual' as const }
    await addPlace('linked', link)
    await addPlace('uploaded')
    await upload('uploaded')
    expect((await merge('linked', 'uploaded')).status).toBe(409)
    expect(await photoOf('linked')).toMatchObject(link)

    for (const id of ['bare1', 'bare2', 'plain']) await addPlace(id)
    for (const id of ['bare1', 'bare2']) await call(photoUpload, 'DELETE', `/api/photo/upload?placeId=${id}`)
    await addPlace('auto', auto)
    await merge('bare1', 'auto')
    expect(await photoOf('bare1')).toMatchObject({ photoUrl: null, photoSource: 'none' })
    await merge('plain', 'bare2')
    expect(await photoOf('plain')).toMatchObject({ photoUrl: null, photoSource: 'none' })
  })

  it('merging moves the photo, or deletes it when the kept place has one', async () => {
    const merge = (keepId: string, dropId: string, deletePhoto?: boolean) =>
      call(mergeApi, 'POST', '/api/places/merge', JSON.stringify({ keepId, dropId, deletePhoto }))
    await addPlace('keep')
    await addPlace('dropA')
    await addPlace('dropB')
    const url = await upload('dropA')
    await upload('dropB')
    await merge('keep', 'dropA')
    expect((await photoOf('keep'))?.photoUrl).toBe(url)
    expect(stored('dropA')).toHaveLength(1)
    // Refused before anything moves, until you say the photo can go.
    const refused = await merge('keep', 'dropB')
    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { error: string }).error).toBe('photo_would_be_deleted')
    expect(stored('dropB')).toHaveLength(1)
    const [visit] = await getDb().select().from(schema.visits).where(eq(schema.visits.id, 'visit-dropB'))
    expect(visit?.placeId).toBe('dropB')
    expect((await merge('keep', 'dropB', true)).status).toBe(200)
    expect((await photoOf('keep'))?.photoUrl).toBe(url)
    expect(stored('dropB')).toHaveLength(0)
  })
})
