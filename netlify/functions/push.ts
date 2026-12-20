import crypto from 'node:crypto'
import type { Config } from '@netlify/functions'
import { count, eq } from 'drizzle-orm'
import { PUSH_KINDS } from '../../shared/types.ts'
import type { PushConfig, PushKind, PushMessage, PushPrefs } from '../../shared/types.ts'
import { isValidTimeZone } from '../../shared/reminders.ts'
import { requireAuth } from '../lib/auth.ts'
import { getDb, schema } from '../lib/db.ts'
import { clientIp, fail, handler, json, methodNotAllowed, readJson } from '../lib/http.ts'
import { deliver, ensurePushTable } from '../lib/push.ts'
import { rateLimit } from '../lib/rateLimit.ts'
import { isPushEndpoint, validSubscriptionKeys, vapidFromEnv } from '../lib/webpush.ts'

/**
 * A personal diary has a handful of devices. The cap stops a leaked session
 * from filling the table, and from turning the hourly sender into a long loop.
 */
const MAX_DEVICES = 25

interface SubscribeBody {
  endpoint?: unknown
  keys?: { p256dh?: unknown; auth?: unknown }
  timezone?: unknown
  notifyHour?: unknown
  kinds?: unknown
  discreet?: unknown
  label?: unknown
}

function parsePrefs(body: SubscribeBody): PushPrefs {
  const timezone = typeof body.timezone === 'string' && isValidTimeZone(body.timezone) ? body.timezone : 'UTC'
  const hour = Number(body.notifyHour)
  const notifyHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9
  const kinds = Array.isArray(body.kinds)
    ? [...new Set(body.kinds.filter((k): k is PushKind => PUSH_KINDS.includes(k as PushKind)))]
    : (['onThisDay'] as PushKind[])
  // Discreet unless explicitly turned off: a lock screen is readable by anyone.
  return { timezone, notifyHour, kinds, discreet: body.discreet !== false }
}

async function subscribe(req: Request): Promise<Response> {
  const verdict = await rateLimit({ bucket: 'push-sub', key: clientIp(req), limit: 30, windowSeconds: 3600 })
  if (!verdict.allowed) return fail(429, 'too_many_requests')

  const body = await readJson<SubscribeBody>(req)
  if (!body || typeof body !== 'object') return fail(422, 'invalid_input', 'Expected a JSON object')
  if (!isPushEndpoint(body.endpoint)) {
    return fail(422, 'invalid_input', 'That is not a browser push service address')
  }
  if (!validSubscriptionKeys(body.keys?.p256dh, body.keys?.auth)) {
    return fail(422, 'invalid_input', 'The subscription keys are malformed')
  }

  const db = getDb()
  const endpoint = body.endpoint
  const [existing] = await db
    .select({ endpoint: schema.pushSubscriptions.endpoint })
    .from(schema.pushSubscriptions)
    .where(eq(schema.pushSubscriptions.endpoint, endpoint))
    .limit(1)
  if (!existing) {
    const [{ n }] = (await db.select({ n: count() }).from(schema.pushSubscriptions)) as [{ n: number }]
    if (n >= MAX_DEVICES) {
      return fail(409, 'too_many_devices', `Notifications are on for ${MAX_DEVICES} devices already. Turn one off first.`)
    }
  }

  const prefs = parsePrefs(body)
  const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) || null : null
  const values = {
    p256dh: body.keys!.p256dh as string,
    auth: body.keys!.auth as string,
    ...prefs,
    label,
    updatedAt: Math.floor(Date.now() / 1000),
  }
  await db
    .insert(schema.pushSubscriptions)
    .values({ endpoint, ...values })
    .onConflictDoUpdate({ target: schema.pushSubscriptions.endpoint, set: values })

  return json({ subscribed: true, prefs })
}

/** A short, stable handle for a device, so the endpoint URL never leaves the server. */
function deviceId(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('base64url').slice(0, 16)
}

export default handler(async (req: Request) => {
  // Owner only, including the read of the public key. Notifications carry
  // diary contents, so a visitor on a PUBLIC_READ deployment cannot sign up.
  const denied = await requireAuth(req)
  if (denied) return denied

  const { pathname, origin } = new URL(req.url)
  const action = pathname.replace(/\/+$/, '').split('/').pop()
  const vapid = vapidFromEnv(origin)
  const db = getDb()
  if (action !== 'push') await ensurePushTable()

  switch (action) {
    case 'push': {
      if (req.method !== 'GET') return methodNotAllowed(['GET'])
      const config: PushConfig = { configured: Boolean(vapid), publicKey: vapid?.publicKey ?? null }
      return json(config)
    }

    case 'subscribe': {
      if (req.method !== 'POST') return methodNotAllowed(['POST'])
      if (!vapid) return fail(503, 'push_not_configured')
      return subscribe(req)
    }

    case 'unsubscribe': {
      if (req.method !== 'POST') return methodNotAllowed(['POST'])
      const body = await readJson<{ endpoint?: unknown }>(req)
      if (typeof body?.endpoint !== 'string') return fail(422, 'invalid_input')
      await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.endpoint, body.endpoint))
      return json({ subscribed: false })
    }

    /** This device's settings, so the switches show what the server will do. */
    case 'device': {
      if (req.method !== 'POST') return methodNotAllowed(['POST'])
      const body = await readJson<{ endpoint?: unknown }>(req)
      if (typeof body?.endpoint !== 'string') return fail(422, 'invalid_input')
      const [row] = await db
        .select()
        .from(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.endpoint, body.endpoint))
        .limit(1)
      if (!row) return json({ subscribed: false })
      const prefs: PushPrefs = {
        timezone: row.timezone,
        notifyHour: row.notifyHour,
        kinds: row.kinds as PushKind[],
        discreet: row.discreet,
      }
      return json({ subscribed: true, prefs })
    }

    /** Every device with notifications on — so a lost one can be switched off from another. */
    case 'devices': {
      if (req.method !== 'POST') return methodNotAllowed(['POST'])
      const body = await readJson<{ endpoint?: unknown }>(req)
      const rows = await db.select().from(schema.pushSubscriptions)
      return json({
        devices: rows
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((r) => ({
            id: deviceId(r.endpoint),
            label: r.label,
            createdAt: r.createdAt,
            lastSeenAt: r.updatedAt,
            current: r.endpoint === body?.endpoint,
          })),
      })
    }

    /** Switches notifications off for one device by id, or for all of them. */
    case 'revoke': {
      if (req.method !== 'POST') return methodNotAllowed(['POST'])
      const body = await readJson<{ id?: unknown; all?: unknown }>(req)
      const rows = await db.select({ endpoint: schema.pushSubscriptions.endpoint }).from(schema.pushSubscriptions)
      const targets = body?.all === true ? rows : rows.filter((r) => deviceId(r.endpoint) === body?.id)
      for (const t of targets) {
        await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.endpoint, t.endpoint))
      }
      return json({ revoked: targets.length })
    }

    /** "This device is still in use" — keeps it inside the sender's freshness window. */
    case 'touch': {
      if (req.method !== 'POST') return methodNotAllowed(['POST'])
      const body = await readJson<{ endpoint?: unknown }>(req)
      if (typeof body?.endpoint !== 'string') return fail(422, 'invalid_input')
      await db
        .update(schema.pushSubscriptions)
        .set({ updatedAt: Math.floor(Date.now() / 1000) })
        .where(eq(schema.pushSubscriptions.endpoint, body.endpoint))
      return json({ ok: true })
    }

    /** A sample notification to this one device, to prove the pipe works. */
    case 'test': {
      if (req.method !== 'POST') return methodNotAllowed(['POST'])
      if (!vapid) return fail(503, 'push_not_configured')
      const verdict = await rateLimit({ bucket: 'push-test', key: clientIp(req), limit: 6, windowSeconds: 600 })
      if (!verdict.allowed) return fail(429, 'too_many_requests')

      const body = await readJson<{ endpoint?: unknown }>(req)
      if (typeof body?.endpoint !== 'string') return fail(422, 'invalid_input')
      const subs = await db
        .select()
        .from(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.endpoint, body.endpoint))
        .limit(1)
      if (!subs.length) return fail(404, 'not_subscribed')

      const message: PushMessage = {
        title: 'Notifications are on',
        body: 'This is how a memory will arrive. Safe travels.',
        url: '/journal',
        tag: 'mwd-test',
      }
      const result = await deliver(subs, message, vapid)
      return json(result, { status: result.sent ? 200 : 502 })
    }

    default:
      return fail(404, 'not_found')
  }
})

export const config: Config = {
  path: [
    '/api/push',
    '/api/push/subscribe',
    '/api/push/unsubscribe',
    '/api/push/device',
    '/api/push/devices',
    '/api/push/revoke',
    '/api/push/touch',
    '/api/push/test',
  ],
}
