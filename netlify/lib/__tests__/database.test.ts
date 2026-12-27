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

const { getDb, schema } = await import('../db.ts')
const { rateLimit } = await import('../rateLimit.ts')
const { upsertPlace } = await import('../places.ts')
const restore = (await import('../../functions/import.ts')).default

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
