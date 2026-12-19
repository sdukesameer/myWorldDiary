/**
 * Web Push, with nothing but node:crypto.
 *
 * Notifications without an app store: Android Chrome, desktop browsers, and
 * iPhone on iOS 16.4+ once the app is added to the Home Screen. Free — the
 * browser vendors run the push services.
 *
 * Written out rather than pulled in as the `web-push` package because the whole
 * protocol is two short RFCs and the package drags in a dependency tree:
 *
 *   RFC 8292  VAPID — an ES256-signed JWT proving which server is sending
 *   RFC 8291  the payload, encrypted to the browser's key (aes128gcm, RFC 8188),
 *             so the push service cannot read a diary entry in transit
 *
 * netlify/lib/__tests__/webpush.test.ts decrypts what this produces with the
 * browser's side of the exchange and verifies the signature, so a mistake here
 * fails a test rather than silently dropping every notification.
 *
 * Keys: `npm run vapid` prints a pair.
 */
import crypto from 'node:crypto'

export interface VapidConfig {
  publicKey: string
  privateKey: string
  subject: string
}

export interface PushTarget {
  endpoint: string
  p256dh: string
  auth: string
}

const b64u = (buf: Uint8Array | Buffer) => Buffer.from(buf).toString('base64url')
// Node's decoder accepts both alphabets and optional padding, so a key pasted in
// standard base64 still works.
const unb64u = (s: string | null | undefined) => Buffer.from(String(s ?? ''), 'base64url')

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) }
}

/**
 * The VAPID settings from the environment, or null when push is not set up.
 * `subject` must be https: or mailto: — Apple refuses anything else.
 */
export function vapidFromEnv(origin?: string): VapidConfig | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  if (!publicKey || !privateKey) return null

  let subject = (process.env.VAPID_SUBJECT ?? '').trim()
  if (!/^(https:|mailto:)/.test(subject)) {
    subject =
      origin && /^https:\/\//.test(origin) && !/localhost|127\.0\.0\.1/.test(origin)
        ? origin
        : 'mailto:push@myworlddiary.invalid'
  }
  return { publicKey: b64u(unb64u(publicKey)), privateKey, subject }
}

function signingKey(publicKey: string, privateKey: string): crypto.KeyObject {
  const pub = unb64u(publicKey)
  const d = unb64u(privateKey)
  if (pub.length !== 65 || pub[0] !== 4) {
    throw new Error('VAPID_PUBLIC_KEY is not an uncompressed P-256 public key')
  }
  if (d.length !== 32) throw new Error('VAPID_PRIVATE_KEY is not a P-256 private key')
  return crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)), d: b64u(d) },
    format: 'jwk',
  })
}

/**
 * The Authorization header. The audience is the push service's origin, so a
 * token minted for Google's service is useless at Apple's and vice versa.
 */
export function vapidHeader(endpoint: string, vapid: VapidConfig, now = Date.now()): string {
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64u(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + 12 * 3600,
        sub: vapid.subject,
      }),
    ),
  )
  const unsigned = `${head}.${claims}`
  const sig = crypto.sign('sha256', Buffer.from(unsigned), {
    key: signingKey(vapid.publicKey, vapid.privateKey),
    dsaEncoding: 'ieee-p1363',
  })
  return `vapid t=${unsigned}.${b64u(sig)}, k=${vapid.publicKey}`
}

/**
 * RFC 8291: one aes128gcm record, encrypted to the subscription's keys.
 * `salt` and `ecdh` are injectable only so the test can be deterministic.
 */
export function encryptPayload(
  text: string,
  keys: { p256dh: string; auth: string },
  { salt = crypto.randomBytes(16), ecdh }: { salt?: Buffer; ecdh?: crypto.ECDH } = {},
): Buffer {
  const uaPublic = unb64u(keys.p256dh)
  const authSecret = unb64u(keys.auth)
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('Bad subscription keys')

  const server = ecdh ?? crypto.createECDH('prime256v1')
  if (!ecdh) server.generateKeys()
  const asPublic = server.getPublicKey()
  const shared = server.computeSecret(uaPublic)

  const hkdf = (ikm: Buffer, saltBuf: Buffer, info: Buffer, len: number) =>
    Buffer.from(crypto.hkdfSync('sha256', ikm, saltBuf, info, len))
  const ikm = hkdf(
    shared,
    authSecret,
    Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]),
    32,
  )
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce)
  // 0x02 marks the last (here, only) record.
  const sealed = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ])

  const header = Buffer.alloc(21)
  salt.copy(header, 0)
  header.writeUInt32BE(4096, 16)
  header[20] = asPublic.length
  return Buffer.concat([header, asPublic, sealed])
}

/**
 * Where a browser's push service lives.
 *
 * The endpoint is handed to us by the client and this server POSTs to it — so
 * without a list, anyone able to save a subscription could point "their device"
 * at any URL (an internal address, a third party) and have the scheduled
 * function call it every hour. Every browser that can receive these uses one of
 * the four below: Chrome and everything built on it (FCM), Firefox, Edge on
 * Windows, and Safari. Pinned to the push hosts themselves, not the whole vendor
 * domain, so a session cannot point the sender at, say, storage.googleapis.com.
 */
const PUSH_HOSTS =
  /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|(?:[a-z0-9-]+\.)*push\.apple\.com)$/i

export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false
  try {
    const u = new URL(endpoint)
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      (u.port === '' || u.port === '443') &&
      PUSH_HOSTS.test(u.hostname)
    )
  } catch {
    return false
  }
}

/** True for a well-formed browser key pair (P-256 point + 16-byte secret). */
export function validSubscriptionKeys(p256dh: unknown, auth: unknown): boolean {
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return false
  if (p256dh.length > 128 || auth.length > 64) return false
  if (!/^[A-Za-z0-9_\-+/=]+$/.test(p256dh) || !/^[A-Za-z0-9_\-+/=]+$/.test(auth)) return false
  const pub = unb64u(p256dh)
  return pub.length === 65 && pub[0] === 4 && unb64u(auth).length >= 16
}

export interface SendResult {
  ok: boolean
  status: number
  /** The browser dropped this subscription; delete it. */
  gone: boolean
  reason: string
}

/**
 * Sends one notification. Never throws for an HTTP failure. `gone` means the
 * browser dropped this subscription (app removed, permission revoked) and it
 * should be deleted.
 */
export async function sendPush(
  sub: PushTarget,
  payload: unknown,
  vapid: VapidConfig,
  { ttl = 24 * 3600, urgency = 'normal' }: { ttl?: number; urgency?: 'low' | 'normal' | 'high' } = {},
): Promise<SendResult> {
  // Not a push service: never called, and reported gone so it is cleared.
  if (!isPushEndpoint(sub.endpoint)) {
    return { ok: false, status: 0, gone: true, reason: 'not a push service' }
  }
  let body: Buffer
  try {
    body = encryptPayload(JSON.stringify(payload), sub)
  } catch (err) {
    // Keys that cannot be encrypted to (not a point on the curve) will never
    // work: report the subscription gone so it is removed, not retried daily.
    return { ok: false, status: 0, gone: true, reason: err instanceof Error ? err.message : String(err) }
  }
  let res: Response
  try {
    res = await fetch(sub.endpoint, {
      method: 'POST',
      // Never follow a redirect: the allowlist above vouches for the host we
      // were given, not for wherever it might send us next.
      redirect: 'manual',
      headers: {
        TTL: String(ttl),
        Urgency: urgency,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        Authorization: vapidHeader(sub.endpoint, vapid),
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(5_000),
    })
  } catch (err) {
    return { ok: false, status: 0, gone: false, reason: err instanceof Error ? err.message : String(err) }
  }
  const gone = res.status === 404 || res.status === 410
  const reason = res.ok ? '' : (await res.text().catch(() => '')).slice(0, 200)
  return { ok: res.ok, status: res.status, gone, reason }
}
