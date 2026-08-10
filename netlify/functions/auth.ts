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

async function login(req: Request): Promise<Response> {
  const ip = clientIp(req)

  // 5 attempts per 15 minutes, then an exponentially growing lockout. This is
  // what makes a single shared passcode safe to expose to the internet.
  const verdict = await rateLimit({
    bucket: LOGIN_BUCKET,
    key: ip,
    limit: 5,
    windowSeconds: 15 * 60,
    backoffSeconds: 60,
  })

  if (!verdict.allowed) {
    return json(
      { error: 'too_many_attempts', retryAfter: verdict.retryAfter },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfter) } },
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
    { headers: { 'Set-Cookie': await createSessionCookie() } },
  )
}

export default handler(async (req: Request) => {
  const { pathname } = new URL(req.url)

  if (pathname.endsWith('/session')) {
    if (req.method !== 'GET') return methodNotAllowed(['GET'])
    return json({ authenticated: await isAuthenticated(req) })
  }

  if (pathname.endsWith('/logout')) {
    if (req.method !== 'POST') return methodNotAllowed(['POST'])
    return json({ authenticated: false }, { headers: { 'Set-Cookie': clearSessionCookie() } })
  }

  if (req.method !== 'POST') return methodNotAllowed(['POST'])
  return login(req)
})

export const config: Config = {
  path: ['/api/login', '/api/logout', '/api/session'],
}
