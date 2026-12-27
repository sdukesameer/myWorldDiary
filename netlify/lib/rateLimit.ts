import { eq, sql } from 'drizzle-orm'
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
  const t = schema.rateLimits

  // One statement, so requests sent at the same moment are each counted. In an
  // upsert every column on the right is the row as it was before this request.
  const blocked = sql`coalesce(${t.blockedUntil}, 0) > ${now}`
  const count = sql`(case when ${t.resetAt} <= ${now} then 1 else ${t.count} + 1 end)`
  const resetAt = sql`(case when ${t.resetAt} <= ${now} then ${now + opts.windowSeconds} else ${t.resetAt} end)`
  // Escalate: each breach within the same window doubles the lockout.
  const block = opts.backoffSeconds
    ? sql`min(${opts.backoffSeconds} * (1 << min(${count} - ${opts.limit} - 1, 20)), ${MAX_BLOCK_SECONDS})`
    : sql`max(${resetAt} - ${now}, 1)`

  const [row] = await db
    .insert(t)
    .values({ id, count: 1, resetAt: now + opts.windowSeconds, blockedUntil: null })
    .onConflictDoUpdate({
      target: t.id,
      set: {
        count: sql`case when ${blocked} then ${t.count} else ${count} end`,
        resetAt: sql`case when ${blocked} then ${t.resetAt} else ${resetAt} end`,
        blockedUntil: sql`case when ${blocked} then ${t.blockedUntil} when ${count} > ${opts.limit} then ${now} + ${block} else null end`,
      },
    })
    .returning()

  if (row?.blockedUntil && row.blockedUntil > now) {
    return { allowed: false, retryAfter: row.blockedUntil - now, remaining: 0 }
  }
  return { allowed: true, retryAfter: 0, remaining: Math.max(opts.limit - (row?.count ?? 1), 0) }
}

/** Clears a key's counters — called after a successful login. */
export async function resetRateLimit(bucket: string, key: string): Promise<void> {
  const db = getDb()
  await db.delete(schema.rateLimits).where(eq(schema.rateLimits.id, `${bucket}:${key}`))
}
