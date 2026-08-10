import { eq } from 'drizzle-orm'
import { getDb, schema } from './db.ts'

export interface RateLimitOptions {
  /** Namespace, e.g. 'login' or 'geocode'. */
  bucket: string
  /** Identity within the bucket — usually the client IP. */
  key: string
  /** Requests permitted per window. */
  limit: number
  /** Window length in seconds. */
  windowSeconds: number
  /**
   * When set, exceeding the limit blocks the key for this many seconds,
   * doubling on each further breach up to 24h. Used for login so repeated
   * guessing gets exponentially more expensive.
   */
  backoffSeconds?: number
}

export interface RateLimitVerdict {
  allowed: boolean
  /** Seconds until the caller may try again; only meaningful when blocked. */
  retryAfter: number
  remaining: number
}

const MAX_BLOCK_SECONDS = 24 * 60 * 60

/**
 * Persistent, best-effort rate limiting backed by Turso.
 *
 * Deliberately not in-memory: serverless instances are recycled constantly, so
 * an in-process counter resets at unpredictable moments and gives an attacker
 * effectively unlimited passcode guesses.
 */
export async function rateLimit(opts: RateLimitOptions): Promise<RateLimitVerdict> {
  const db = getDb()
  const id = `${opts.bucket}:${opts.key}`
  const now = Math.floor(Date.now() / 1000)

  const [row] = await db
    .select()
    .from(schema.rateLimits)
    .where(eq(schema.rateLimits.id, id))
    .limit(1)

  if (row?.blockedUntil && row.blockedUntil > now) {
    return { allowed: false, retryAfter: row.blockedUntil - now, remaining: 0 }
  }

  const windowExpired = !row || row.resetAt <= now
  const count = windowExpired ? 1 : row.count + 1
  const resetAt = windowExpired ? now + opts.windowSeconds : row.resetAt

  if (count > opts.limit) {
    // Escalate: each breach within the same window doubles the lockout.
    const breaches = count - opts.limit
    const block = opts.backoffSeconds
      ? Math.min(opts.backoffSeconds * 2 ** (breaches - 1), MAX_BLOCK_SECONDS)
      : Math.max(resetAt - now, 1)

    await db
      .insert(schema.rateLimits)
      .values({ id, count, resetAt, blockedUntil: now + block })
      .onConflictDoUpdate({
        target: schema.rateLimits.id,
        set: { count, resetAt, blockedUntil: now + block },
      })

    return { allowed: false, retryAfter: block, remaining: 0 }
  }

  await db
    .insert(schema.rateLimits)
    .values({ id, count, resetAt, blockedUntil: null })
    .onConflictDoUpdate({
      target: schema.rateLimits.id,
      set: { count, resetAt, blockedUntil: null },
    })

  return { allowed: true, retryAfter: 0, remaining: opts.limit - count }
}

/** Clears a key's counters — called after a successful login. */
export async function resetRateLimit(bucket: string, key: string): Promise<void> {
  const db = getDb()
  await db.delete(schema.rateLimits).where(eq(schema.rateLimits.id, `${bucket}:${key}`))
}
