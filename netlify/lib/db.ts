import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import * as schema from '../../db/schema.ts'
import { env } from './env.ts'

/**
 * Turso speaks HTTP, so there is no connection pool to exhaust and no cold
 * "wake the database" step — which is exactly why it was chosen over a
 * Postgres that sleeps on inactivity.
 *
 * The client is created lazily and cached on the module, so warm function
 * invocations reuse it while a cold start still fails loudly if env is missing.
 */
let cached: ReturnType<typeof build> | null = null

function build() {
  const client = createClient({
    url: env.databaseUrl,
    authToken: env.databaseAuthToken,
  })
  return drizzle(client, { schema })
}

export function getDb() {
  if (!cached) cached = build()
  return cached
}

export { schema }
export type Db = ReturnType<typeof getDb>
