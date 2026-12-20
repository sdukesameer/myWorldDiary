/**
 * The reminder sender. Runs every hour on Netlify's scheduler.
 *
 * Each device chose an hour of *its own* day (9am by default), so rather than
 * one global send this wakes hourly and asks, per device, "is it that hour
 * where you are, and have you not had today's yet?". `last_sent_on` records the
 * device-local date that was handled, which is what makes a retried or doubled
 * run harmless and means a day with nothing to say is still marked done.
 *
 * Scheduled functions cannot be called over HTTP in production, so there is no
 * route to guard here: only Netlify's scheduler can start this.
 */
import type { Config } from '@netlify/functions'
import { and, eq, lt, or, isNull } from 'drizzle-orm'
import { env } from '../lib/env.ts'
import type { PushKind } from '../../shared/types.ts'
import { buildReminders, localMoment } from '../../shared/reminders.ts'
import { getDb, schema } from '../lib/db.ts'
import { deliver, ensurePushTable, loadReminderData } from '../lib/push.ts'
import { vapidFromEnv } from '../lib/webpush.ts'

export default async () => {
  const vapid = vapidFromEnv(process.env.URL)
  if (!vapid) return

  const db = getDb()
  const now = new Date()

  try {
    await ensurePushTable()
    const subs = await db.select().from(schema.pushSubscriptions)
    // A device that has not opened the app for longer than a login lasts is
    // treated as lost or abandoned: it gets nothing until it is opened again
    // (which refreshes updated_at). Stops a forgotten phone in a drawer, or a
    // stolen one, receiving the diary indefinitely.
    const freshAfter = Math.floor(now.getTime() / 1000) - env.sessionTtlDays * 86_400
    const due = subs.filter((s) => {
      if (s.updatedAt < freshAfter) return false
      const local = localMoment(now, s.timezone)
      return local.hour === s.notifyHour && s.lastSentOn !== local.date
    })

    if (due.length) {
      // Loaded once for every device due this hour, and only when one is.
      const data = await loadReminderData()
      // Devices in parallel (each send times out at 5s), so one slow push
      // service cannot push the run past the scheduler's 30-second limit and
      // make every later device miss its hour.
      const results = await Promise.allSettled(
        due.map(async (sub) => {
          const local = localMoment(now, sub.timezone)
          const messages = buildReminders(data.visits, data.wishes, local, {
            kinds: sub.kinds as PushKind[],
            discreet: sub.discreet,
          })
          let sent = 0
          for (const message of messages) {
            const r = await deliver([sub], message, vapid)
            sent += r.sent
            if (r.removed) break
          }
          await db
            .update(schema.pushSubscriptions)
            .set({ lastSentOn: local.date })
            .where(eq(schema.pushSubscriptions.endpoint, sub.endpoint))
          return sent
        }),
      )
      const sent = results.reduce((n, r) => n + (r.status === 'fulfilled' ? r.value : 0), 0)
      for (const r of results) if (r.status === 'rejected') console.error('[push-daily] device failed', r.reason)
      console.log(`[push-daily] ${due.length} device(s) due, ${sent} notification(s) sent`)
    }
  } catch (err) {
    console.error('[push-daily] failed', err)
  }

  // Housekeeping while we are awake: rate-limit rows from windows long closed.
  const day = Math.floor(Date.now() / 1000) - 24 * 3600
  await db
    .delete(schema.rateLimits)
    .where(
      and(
        lt(schema.rateLimits.resetAt, day),
        or(isNull(schema.rateLimits.blockedUntil), lt(schema.rateLimits.blockedUntil, day)),
      ),
    )
    .catch((err: unknown) => console.error('[push-daily] rate-limit purge failed', err))
}

export const config: Config = { schedule: '@hourly' }
