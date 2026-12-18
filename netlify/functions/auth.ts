import type { Config } from '@netlify/functions'
import { env } from '../lib/env.ts'
import {
  clearSessionCookie,
  createSessionCookie,
  isAuthenticated,
  safeEqual,
} from '../lib/auth.ts'
import { clientIp, fail, handler, json, readJson, methodNotAllowed } from '../lib/http.ts'
import { rateLimit, resetRateLimit } from '../lib/rateLimit.ts'

const LOGIN_BUCKET = 'login'
/** Login attempts per hour from all IPs together. */
const GLOBAL_LOGIN_LIMIT = 30

async function login(req: Request): Promise<Response> {
  const ip = clientIp(req)

  /**
   * Three attempts, then 15 minutes, then 30, then an hour, doubling from there.
   *
   * A single shared passcode on a page anyone can load is only safe if guessing is
   * expensive, and the cost has to grow: a fixed lockout just paces an attacker.
   * `rateLimit` doubles `backoffSeconds` on each further breach within the window,
   * so 900s gives exactly 15 / 30 / 60 / 120 minutes, capped at 24 hours.
   */
  const verdict = await rateLimit({
    bucket: LOGIN_BUCKET,
    key: ip,
    limit: 3,
    windowSeconds: 15 * 60,
    backoffSeconds: 15 * 60,
  })

  if (!verdict.allowed) {
    return json(
      { error: 'too_many_attempts', retryAfter: verdict.retryAfter },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfter) } },
    )
  }

  /**
   * A ceiling across every IP as well. The per-IP lockout above does nothing
   * against guesses spread over many addresses (a botnet, rotating proxies), so
   * all attempts together are capped too. The cost is that a flood can stop the
   * owner *signing in* for up to an hour — an existing session keeps working —
   * which is the right trade for a private diary.
   */
  const everyone = await rateLimit({
    bucket: LOGIN_BUCKET,
    key: '*',
    limit: GLOBAL_LOGIN_LIMIT,
    windowSeconds: 60 * 60,
  })
  if (!everyone.allowed) {
    return json(
      { error: 'too_many_attempts', retryAfter: everyone.retryAfter },
      { status: 429, headers: { 'Retry-After': String(everyone.retryAfter) } },
    )
  }

  const body = await readJson<{ passcode?: unknown }>(req)
  const passcode = typeof body?.passcode === 'string' ? body.passcode : ''

  if (!safeEqual(passcode, env.adminPasscode)) {
    // Deliberately vague: never hint at length or partial correctness.
    return fail(401, 'invalid_passcode')
  }

  await resetRateLimit(LOGIN_BUCKET, ip)

  return json(
    { authenticated: true },
    { headers: { 'Set-Cookie': await createSessionCookie(req) } },
  )
}

export default handler(async (req: Request) => {
  const { pathname } = new URL(req.url)

  if (pathname.endsWith('/session')) {
    if (req.method !== 'GET') return methodNotAllowed(['GET'])
    // `publicRead` tells the client whether to render a read-only visitor view or
    // the passcode screen. It is the one piece of configuration the browser needs.
    return json({
      authenticated: await isAuthenticated(req),
      publicRead: env.publicRead,
    })
  }

  if (pathname.endsWith('/logout')) {
    if (req.method !== 'POST') return methodNotAllowed(['POST'])
    return json({ authenticated: false }, { headers: { 'Set-Cookie': clearSessionCookie(req) } })
  }

  if (req.method !== 'POST') return methodNotAllowed(['POST'])
  return login(req)
})

export const config: Config = {
  path: ['/api/login', '/api/logout', '/api/session'],
}
