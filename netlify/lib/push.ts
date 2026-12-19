import { eq, inArray } from 'drizzle-orm'
import type { PushMessage } from '../../shared/types.ts'
import type { ReminderVisit, ReminderWish } from '../../shared/reminders.ts'
import { getDb, schema } from './db.ts'
import { sendPush } from './webpush.ts'
import type { VapidConfig } from './webpush.ts'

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
