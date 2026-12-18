import type { ApiError } from '../../shared/types.ts'

const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  // Every response here carries personal diary data.
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
}

export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { ...BASE_HEADERS, ...(init.headers as Record<string, string>) },
  })
}

export function fail(status: number, error: string, detail?: string): Response {
  const body: ApiError = detail ? { error, detail } : { error }
  return json(body, { status })
}

export const unauthorized = () => fail(401, 'unauthorized')
export const methodNotAllowed = (allowed: string[]) =>
  json({ error: 'method_not_allowed' } satisfies ApiError, {
    status: 405,
    headers: { Allow: allowed.join(', ') },
  })

/**
 * Wraps a handler so an unexpected throw becomes a 500 with a logged stack
 * rather than an opaque platform error page. The message is only echoed back
 * in local dev — anywhere public it could leak table names or env details.
 */
export function handler(
  fn: (req: Request) => Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      return await fn(req)
    } catch (err) {
      console.error('[myWorldDiary] unhandled error', err)
      // Echoed only under `netlify dev`. Deploy previews and branch deploys are
      // public URLs on the same database, so they get the production behaviour.
      const isLocalDev = process.env.NETLIFY_DEV === 'true'
      return fail(
        500,
        'internal_error',
        isLocalDev ? (err instanceof Error ? err.message : String(err)) : undefined,
      )
    }
  }
}

/** Best-effort client IP, used only for rate-limit bucketing. */
export function clientIp(req: Request): string {
  // Only the address Netlify itself sets. X-Forwarded-For is never read: a client can
  // write anything there, and a fresh fake address per request would dodge the per-IP
  // login lockout.
  return req.headers.get('x-nf-client-connection-ip') || 'unknown'
}

export async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T
  } catch {
    return null
  }
}
