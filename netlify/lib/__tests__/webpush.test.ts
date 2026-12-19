import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  encryptPayload,
  generateVapidKeys,
  isPushEndpoint,
  sendPush,
  validSubscriptionKeys,
  vapidHeader,
} from '../webpush.ts'

const b64u = (b: Buffer) => b.toString('base64url')

/** The browser's half: a P-256 key pair and a 16-byte auth secret. */
function browser() {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = crypto.randomBytes(16)
  return { ecdh, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) }, auth }
}

/** RFC 8291 decryption, exactly as a browser does it. */
function decrypt(body: Buffer, ua: ReturnType<typeof browser>): string {
  const salt = body.subarray(0, 16)
  const idlen = body[20]!
  const asPublic = body.subarray(21, 21 + idlen)
  const sealed = body.subarray(21 + idlen)
  const shared = ua.ecdh.computeSecret(asPublic)
  const hkdf = (ikm: Buffer, s: Buffer, info: Buffer, len: number) =>
    Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, len))
  const ikm = hkdf(
    shared,
    ua.auth,
    Buffer.concat([Buffer.from('WebPush: info\0'), ua.ecdh.getPublicKey(), asPublic]),
    32,
  )
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce)
  d.setAuthTag(sealed.subarray(sealed.length - 16))
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()])
  expect(plain[plain.length - 1]).toBe(2) // last-record delimiter
  return plain.subarray(0, plain.length - 1).toString('utf8')
}

describe('encryptPayload', () => {
  it('round-trips through the browser side of the exchange', () => {
    const ua = browser()
    const text = JSON.stringify({ title: 'On this day', body: 'Jaipur 🇮🇳 — 3 years ago' })
    expect(decrypt(encryptPayload(text, ua.keys), ua)).toBe(text)
  })

  it('uses a fresh key and salt every time, so equal payloads never look equal', () => {
    const ua = browser()
    const a = encryptPayload('same', ua.keys)
    const b = encryptPayload('same', ua.keys)
    expect(a.equals(b)).toBe(false)
  })

  it('refuses malformed subscription keys', () => {
    expect(() => encryptPayload('x', { p256dh: 'AAAA', auth: 'AAAA' })).toThrow()
  })
})

describe('vapidHeader', () => {
  it('is an ES256 JWT for the push service origin, verifiable with the public key', () => {
    const keys = generateVapidKeys()
    const header = vapidHeader(
      'https://fcm.googleapis.com/fcm/send/abc',
      { ...keys, subject: 'mailto:me@example.com' },
      1_700_000_000_000,
    )
    const m = header.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)
    expect(m).not.toBeNull()
    const [, head, claims, sig, k] = m!
    expect(k).toBe(keys.publicKey)
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: 1_700_000_000 + 12 * 3600,
      sub: 'mailto:me@example.com',
    })
    const pub = Buffer.from(keys.publicKey, 'base64url')
    const key = crypto.createPublicKey({
      key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) },
      format: 'jwk',
    })
    const ok = crypto.verify(
      'sha256',
      Buffer.from(`${head}.${claims}`),
      { key, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig!, 'base64url'),
    )
    expect(ok).toBe(true)
  })
})

describe('isPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/QOabc',
  ])('accepts the real push service %s', (url) => {
    expect(isPushEndpoint(url)).toBe(true)
  })

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc', // not https
    'https://evil.example.com/collect',
    'https://googleapis.com.evil.example/x', // suffix trick
    'https://evilgoogleapis.com/x', // no dot boundary
    'https://user:pw@fcm.googleapis.com/x', // credentials
    'https://fcm.googleapis.com:8443/x', // odd port
    'https://169.254.169.254/latest/meta-data',
    'https://storage.googleapis.com/bucket/x', // a Google API, but not push
    'https://www.apple.com/x', // Apple, but not push
    'https://fcm.googleapis.com./x', // trailing dot
    'https://localhost/x',
    'javascript:alert(1)',
    '',
    42,
    null,
  ])('refuses %s', (url) => {
    expect(isPushEndpoint(url)).toBe(false)
  })
})

describe('validSubscriptionKeys', () => {
  it('accepts a real browser key pair', () => {
    expect(validSubscriptionKeys(browser().keys.p256dh, browser().keys.auth)).toBe(true)
  })
  it('refuses junk', () => {
    expect(validSubscriptionKeys('abc', 'def')).toBe(false)
    expect(validSubscriptionKeys(undefined, undefined)).toBe(false)
    expect(validSubscriptionKeys('<script>', 'x'.repeat(30))).toBe(false)
  })
})

describe('sendPush', () => {
  it('drops a subscription whose key is not a real curve point instead of retrying forever', async () => {
    const keys = generateVapidKeys()
    const bogus = Buffer.alloc(65, 7)
    bogus[0] = 4
    const r = await sendPush(
      { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: bogus.toString('base64url'), auth: b64u(crypto.randomBytes(16)) },
      { title: 't' },
      { ...keys, subject: 'mailto:a@b.c' },
    )
    expect(r).toMatchObject({ ok: false, gone: true })
  })

  it('never calls an endpoint outside the allowlist, and marks it gone', async () => {
    const keys = generateVapidKeys()
    const r = await sendPush(
      { endpoint: 'https://attacker.example/x', ...browser().keys },
      { title: 't' },
      { ...keys, subject: 'mailto:a@b.c' },
    )
    expect(r).toMatchObject({ ok: false, gone: true, status: 0 })
  })
})
