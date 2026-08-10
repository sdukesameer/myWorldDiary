/**
 * "On this day" reminders.
 *
 * ## What this can and cannot do
 *
 * It shows a notification when the app is opened and something happened on
 * today's date in an earlier year, at most once a day. That is a *local*
 * notification, raised by the page through the service worker.
 *
 * It is deliberately not Web Push. A real push — one that arrives while the app
 * is closed — needs a server holding VAPID keys, a subscription store, and
 * something running on a schedule to send it. This app has no always-on server
 * by design (it is Netlify Functions and a passcode), so a push subscription
 * would have nothing to trigger it. The Notification Triggers API would have
 * solved it without a server, but it never shipped outside a Chrome origin trial.
 *
 * So this fires on open. Installed to the home screen and opened most days,
 * that is most of the value; the honest version of the feature rather than a
 * broken version of a better one.
 */

const ENABLED_KEY = 'mwd-on-this-day'
const LAST_SHOWN_KEY = 'mwd-on-this-day-shown'

export function notificationsSupported(): boolean {
  return typeof Notification !== 'undefined' && 'serviceWorker' in navigator
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return notificationsSupported() ? Notification.permission : 'unsupported'
}

export function onThisDayEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Turns the reminder on, asking for permission if it has not been granted.
 *
 * Returns whether it ended up enabled — permission can be denied, and a denied
 * permission cannot be re-requested, so the caller has to be able to say so.
 */
export async function enableOnThisDay(): Promise<boolean> {
  if (!notificationsSupported()) return false

  let permission = Notification.permission
  if (permission === 'default') permission = await Notification.requestPermission()
  if (permission !== 'granted') return false

  try {
    localStorage.setItem(ENABLED_KEY, '1')
  } catch {
    /* it will simply not persist across reloads */
  }
  return true
}

export function disableOnThisDay(): void {
  try {
    localStorage.removeItem(ENABLED_KEY)
  } catch {
    /* nothing to do */
  }
}

/** Today as YYYY-MM-DD in the device's own timezone, not UTC. */
function localToday(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export interface OnThisDayEntry {
  year: string
  placeName: string
  placeId: string
  title: string | null
}

/**
 * Shows the reminder, at most once per calendar day.
 *
 * The once-a-day guard is stored locally rather than derived from anything on the
 * server: it is about this device's notification tray, and two devices should
 * each get their own.
 */
export async function maybeShowOnThisDay(entries: OnThisDayEntry[]): Promise<void> {
  if (!entries.length || !onThisDayEnabled()) return
  if (notificationPermission() !== 'granted') return

  const today = localToday()
  try {
    if (localStorage.getItem(LAST_SHOWN_KEY) === today) return
    localStorage.setItem(LAST_SHOWN_KEY, today)
  } catch {
    // Without storage this would fire on every load, which is worse than not
    // firing at all.
    return
  }

  const first = entries[0]!
  const body =
    entries.length === 1
      ? `${first.year} — ${first.placeName}${first.title ? `: ${first.title}` : ''}`
      : `${first.placeName} in ${first.year}, and ${entries.length - 1} other${
          entries.length === 2 ? '' : 's'
        }.`

  try {
    const registration = await navigator.serviceWorker.ready
    await registration.showNotification('On this day', {
      body,
      icon: '/icon-192.png',
      badge: '/favicon-32.png',
      tag: 'mwd-on-this-day',
      // Opening the notification lands on the place it is about.
      data: { url: `/?place=${first.placeId}` },
    })
  } catch {
    /* the tray is a nice-to-have; never let it break the page */
  }
}
