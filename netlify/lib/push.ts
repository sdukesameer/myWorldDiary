import { eq, inArray, sql } from 'drizzle-orm'
import type { PushMessage } from '../../shared/types.ts'
import type { ReminderVisit, ReminderWish } from '../../shared/reminders.ts'
import { getDb, schema } from './db.ts'
import { sendPush } from './webpush.ts'
import type { VapidConfig } from './webpush.ts'

/**
 * Makes sure the subscriptions table exists before anything reads or writes it.
 *
 * Schema changes here are applied by hand (`npm run db:migrate` from your own
 * machine), and that step is easy to miss after a deploy: the first person to
 * switch notifications on then got a bare 500. The table is new and additive,
 * so the function creates it itself when absent. The statement is exactly
 * migration 0002, which is also written IF NOT EXISTS, so running the
 * migration afterwards is still harmless. Once per warm instance.
 */
let ensured: Promise<void> | null = null
export function ensurePushTable(): Promise<void> {
  ensured ??= getDb()
    .run(
      sql.raw(`CREATE TABLE IF NOT EXISTS \`push_subscriptions\` (
  \`endpoint\` text PRIMARY KEY NOT NULL,
  \`p256dh\` text NOT NULL,
  \`auth\` text NOT NULL,
  \`timezone\` text DEFAULT 'UTC' NOT NULL,
  \`notify_hour\` integer DEFAULT 9 NOT NULL,
  \`kinds\` text DEFAULT '["onThisDay"]' NOT NULL,
  \`discreet\` integer DEFAULT true NOT NULL,
  \`last_sent_on\` text,
  \`label\` text,
  \`created_at\` integer DEFAULT (unixepoch()) NOT NULL,
  \`updated_at\` integer DEFAULT (unixepoch()) NOT NULL
)`),
    )
    .then(() => undefined)
    .catch((err: unknown) => {
      ensured = null // try again next time rather than caching the failure
      throw err
    })
  return ensured
}

/**
 * Sends one message to each given device, and forgets every device the push
 * service reports as gone — so the list cleans itself up as phones are wiped or
 * the app is uninstalled.
 */
export async function deliver(
  subs: schema.PushSubscriptionRow[],
  message: PushMessage,
  vapid: VapidConfig,
): Promise<{ sent: number; failed: number; removed: number }> {
  const results = await Promise.all(
    subs.map((s) => sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, message, vapid)),
  )
  const gone = subs.filter((_, i) => results[i]!.gone).map((s) => s.endpoint)
  if (gone.length) {
    await getDb()
      .delete(schema.pushSubscriptions)
      .where(inArray(schema.pushSubscriptions.endpoint, gone))
  }
  const failed = results.filter((r) => !r.ok && !r.gone)
  for (const r of failed) console.warn('[push] send failed', r.status, r.reason)
  return {
    sent: results.filter((r) => r.ok).length,
    failed: failed.length,
    removed: gone.length,
  }
}

/** Just enough of the diary to word a reminder. */
export async function loadReminderData(): Promise<{
  visits: ReminderVisit[]
  wishes: ReminderWish[]
}> {
  const db = getDb()
  const visits = await db
    .select({
      id: schema.visits.id,
      placeId: schema.visits.placeId,
      placeName: schema.places.name,
      countryCode: schema.places.countryCode,
      visitedOn: schema.visits.visitedOn,
      precision: schema.visits.precision,
      title: schema.visits.title,
    })
    .from(schema.visits)
    .innerJoin(schema.places, eq(schema.places.id, schema.visits.placeId))

  const wishes = await db
    .select({
      id: schema.wishlist.id,
      placeName: schema.places.name,
      countryCode: schema.places.countryCode,
    })
    .from(schema.wishlist)
    .innerJoin(schema.places, eq(schema.places.id, schema.wishlist.placeId))
    .orderBy(schema.wishlist.createdAt)

  return { visits, wishes }
}
