import { SignJWT, jwtVerify } from 'jose'
import { env } from './env.ts'
import { unauthorized } from './http.ts'

const COOKIE_NAME = 'mwd_session'
const ISSUER = 'myworlddiary'

function secretKey(): Uint8Array {
  return new TextEncoder().encode(env.sessionSecret)
}

/**
 * Constant-time string comparison.
 *
 * A plain `===` on the passcode short-circuits at the first differing byte, so
 * response timing leaks how many leading characters were correct — enough to
 * recover a passcode character by character. This always walks the full length.
 */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const bufA = enc.encode(a)
  const bufB = enc.encode(b)
  // Length itself is not secret-dependent in a way that helps an attacker here,
  // but we still compare every byte of the longer buffer to keep timing flat.
  const len = Math.max(bufA.length, bufB.length)
  let diff = bufA.length ^ bufB.length
  for (let i = 0; i < len; i++) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0)
  }
  return diff === 0
}

/**
 * Secure whenever the request itself arrived over HTTPS, not only when the
 * environment says "production": deploy previews and branch deploys are HTTPS
 * too, and a session cookie there must never be sent over plain HTTP.
 */
function isSecureRequest(req: Request): boolean {
  if (env.isProduction) return true
  try {
    return new URL(req.url).protocol === 'https:'
  } catch {
    return false
  }
}

export async function createSessionCookie(req: Request): Promise<string> {
  const maxAgeSeconds = env.sessionTtlDays * 24 * 60 * 60
  const token = await new SignJWT({ role: 'owner' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${env.sessionTtlDays}d`)
    .sign(secretKey())

  // HttpOnly: unreadable from JS, so an injected script cannot steal the session.
  // SameSite=Strict: the cookie is never sent on cross-site requests, which
  // removes CSRF as a concern for the mutating endpoints.
  const parts = [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
  ]
  if (isSecureRequest(req)) parts.push('Secure')
  return parts.join('; ')
}

export function clearSessionCookie(req: Request): string {
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0']
  if (isSecureRequest(req)) parts.push('Secure')
  return parts.join('; ')
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim())
    }
  }
  return null
}

export async function isAuthenticated(req: Request): Promise<boolean> {
  try {
    // Inside the try: a malformed %-escape in the cookie makes decodeURIComponent
    // throw, and that must read as "not signed in", not as a 500.
    const token = readCookie(req, COOKIE_NAME)
    if (!token) return false
    // Pin the algorithm: only the one this app signs with is ever accepted.
    await jwtVerify(token, secretKey(), { issuer: ISSUER, algorithms: ['HS256'] })
    return true
  } catch {
    return false
  }
}

/**
 * Gate for read-only endpoints.
 *
 * Passes when the reader is the owner, or when the deployment has been published
 * with PUBLIC_READ. Kept separate from `requireAuth` so that opening up reads can
 * never accidentally open up a write: a handler has to ask for the weaker gate by
 * name, and every mutating one still asks for the stronger.
 */
export async function requireReadAccess(req: Request): Promise<Response | null> {
  if (env.publicRead) return null
  return (await isAuthenticated(req)) ? null : unauthorized()
}

/**
 * Gate for every endpoint except /api/login.
 *
 * Returns a 401 Response to return early, or null when the caller may proceed.
 * This covers reads as well as writes: the diary is private, so an
 * unauthenticated GET /api/atlas must reveal nothing.
 */
export async function requireAuth(req: Request): Promise<Response | null> {
  return (await isAuthenticated(req)) ? null : unauthorized()
}
