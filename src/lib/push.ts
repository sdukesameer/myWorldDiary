/**
 * Notifications on this device, sent by the server (Web Push).
 *
 * Unlike the older on-open reminder in notify.ts, these arrive with the app
 * closed: the hourly function sends them at the hour you picked, in your time
 * zone. Works on Android, desktop browsers, and iPhone (iOS 16.4+) once the app
 * has been added to the Home Screen — Safari in a tab has no push at all.
 *
 * Per device, not per account: switching it on here says nothing about your
 * other phone.
 */
import type { PushConfig, PushKind, PushPrefs } from '@shared/types'
import { ApiError } from './api'
import { isIOS, isStandalone } from './pwa'

export type PushStatus =
  /** Subscribed on this device. */
  | 'on'
  | 'off'
  /** The user blocked notifications for this site. */
  | 'denied'
  /** iPhone in a Safari tab: install to the Home Screen first. */
  | 'ios-install'
  /** The browser has no push (or no service worker: plain http, private mode). */
  | 'unsupported'
  /** The deployment has no VAPID keys yet. */
  | 'not-configured'

export const DEFAULT_PREFS: PushPrefs = {
  timezone: 'UTC',
  notifyHour: 9,
  kinds: ['onThisDay', 'monthly'],
  // On by default: a lock screen is readable by anyone holding the phone.
  discreet: true,
}

export const KIND_LABELS: Record<PushKind, { title: string; detail: string }> = {
  onThisDay: {
    title: 'On this day',
    detail: 'The morning of an anniversary of somewhere you went',
  },
  monthly: {
    title: 'Monthly memories',
    detail: 'On the 1st, where you were this month in past years',
  },
  wishlist: {
    title: 'Wishlist nudge',
    detail: 'First Sunday of the month, a place you still want to see',
  },
}

function supported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const code: string = data.error ?? 'request_failed'
    throw new ApiError(res.status, code, friendlyError(res.status, code, data.detail))
  }
  return data as T
}

/**
 * Words for the person at the switch. A server code like `internal_error` means
 * nothing to them; what they need is whether to retry, sign in or wait.
 */
function friendlyError(status: number, code: string, detail?: string): string {
  // Validation messages from the server are already written for people.
  if (status === 422 && detail) return detail
  if (status === 409 && detail) return detail
  if (status === 401) return 'Your session has ended. Sign in again, then turn notifications on.'
  if (status === 429) return 'Too many tries in a short time. Wait a few minutes and try again.'
  if (status === 503 || code === 'push_not_configured') return 'Notifications are not set up on this site yet.'
  if (status === 502) return 'The push service did not accept the message. Turn notifications off and on again.'
  if (status === 404 && code === 'not_subscribed') return 'This device is not signed up for notifications any more. Turn them on again.'
  return 'Something went wrong on the server. Try again in a moment.'
}

let configCache: Promise<PushConfig> | null = null
export function pushConfig(): Promise<PushConfig> {
  configCache ??= fetch('/api/push', { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<PushConfig>) : { configured: false, publicKey: null }))
    .catch(() => {
      configCache = null
      return { configured: false, publicKey: null }
    })
  return configCache
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null
  // getRegistration rather than .ready: .ready never resolves where the worker
  // did not register (dev, plain http), and the switch would hang forever.
  return (await navigator.serviceWorker.getRegistration()) ?? null
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registration()
  return reg ? reg.pushManager.getSubscription() : null
}

export async function pushStatus(): Promise<PushStatus> {
  if (isIOS() && !isStandalone()) return 'ios-install'
  if (!supported()) return 'unsupported'
  const config = await pushConfig()
  if (!config.configured) return 'not-configured'
  if (Notification.permission === 'denied') return 'denied'
  try {
    const sub = await currentSubscription()
    if (!sub) return 'off'
    // The browser's own word is not enough: a sign-up whose server half failed
    // (or a device switched off from another one) leaves a local subscription
    // the server will never send to. Ask, and tidy up so the switch tells the truth.
    const known = await post<{ subscribed: boolean }>('/api/push/device', { endpoint: sub.endpoint }).catch(() => null)
    if (known && !known.subscribed) {
      await sub.unsubscribe().catch(() => {})
      return 'off'
    }
    return 'on'
  } catch {
    return 'off'
  }
}

/** This device's saved settings, or the defaults when it is not subscribed. */
export async function devicePrefs(): Promise<PushPrefs> {
  const sub = await currentSubscription().catch(() => null)
  if (!sub) return { ...DEFAULT_PREFS, timezone: deviceTimeZone() }
  const res = await post<{ subscribed: boolean; prefs?: PushPrefs }>('/api/push/device', {
    endpoint: sub.endpoint,
  }).catch(() => null)
  return res?.prefs ?? { ...DEFAULT_PREFS, timezone: deviceTimeZone() }
}

function bytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function deviceLabel(): string {
  const ua = navigator.userAgent
  const os = /iphone|ipad/i.test(ua)
    ? 'iPhone'
    : /android/i.test(ua)
      ? 'Android'
      : /mac/i.test(ua)
        ? 'Mac'
        : /windows/i.test(ua)
          ? 'Windows'
          : 'Device'
  const browser = /edg\//i.test(ua) ? 'Edge' : /chrome/i.test(ua) ? 'Chrome' : /firefox/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : ''
  return [os, browser].filter(Boolean).join(' · ')
}

/**
 * Turns notifications on for this device, or saves new settings for it.
 * Must run from a tap: iOS only shows the permission sheet for one.
 */
export async function enablePush(prefs: PushPrefs): Promise<void> {
  const config = await pushConfig()
  if (!config.configured || !config.publicKey) {
    throw new Error('Notifications are not set up on this deployment yet.')
  }

  if (Notification.permission !== 'granted') {
    const perm = await Notification.requestPermission()
    if (perm !== 'granted') {
      throw new Error(
        perm === 'denied'
          ? 'Notifications are blocked. Allow them for this app in your browser or phone settings.'
          : 'Permission was not given.',
      )
    }
  }

  const reg = await registration()
  if (!reg) throw new Error('The app is still installing. Try again in a moment.')

  let sub = await reg.pushManager.getSubscription()
  // A subscription made under a different server key cannot be used, and
  // subscribe() refuses to replace it — so drop it first.
  const want = bytes(config.publicKey)
  if (sub?.options.applicationServerKey) {
    const had = new Uint8Array(sub.options.applicationServerKey)
    if (had.length !== want.length || had.some((b, i) => b !== want[i])) {
      await sub.unsubscribe()
      sub = null
    }
  }
  const created = !sub
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want })

  const json = sub.toJSON()
  try {
    await post('/api/push/subscribe', {
      endpoint: json.endpoint,
      keys: json.keys,
      ...prefs,
      timezone: deviceTimeZone(),
      label: deviceLabel(),
    })
  } catch (err) {
    // Without the server's half nothing would ever arrive, so do not leave the
    // browser believing it is subscribed.
    if (created) await sub.unsubscribe().catch(() => {})
    throw err
  }
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  await post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
  await sub.unsubscribe()
}

export interface PushDevice {
  id: string
  label: string | null
  createdAt: number
  lastSeenAt: number
  current: boolean
}

/** Every device with notifications on, this one marked. */
export async function listDevices(): Promise<PushDevice[]> {
  const sub = await currentSubscription().catch(() => null)
  const res = await post<{ devices: PushDevice[] }>('/api/push/devices', { endpoint: sub?.endpoint ?? null })
  return res.devices
}

/** Switches one device off (or every device, with `'all'`) from here. */
export async function revokeDevice(id: string | 'all'): Promise<void> {
  await post('/api/push/revoke', id === 'all' ? { all: true } : { id })
}

/**
 * Called when the app opens: tells the server this device is still in use, so
 * it stays inside the sender's freshness window. Silent and best effort.
 */
export async function touchDevice(): Promise<void> {
  try {
    const sub = await currentSubscription()
    if (sub) await post('/api/push/touch', { endpoint: sub.endpoint })
  } catch {
    /* ignore */
  }
}

/** A sample notification to this device. */
export async function sendTestPush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) throw new Error('Notifications are not on for this device.')
  await post('/api/push/test', { endpoint: sub.endpoint })
}

/**
 * Before locking: this device should stop receiving the diary's memories. Best
 * effort — signing out must never be blocked by it.
 */
export async function forgetDevice(): Promise<void> {
  try {
    await disablePush()
  } catch {
    /* ignore */
  }
}
