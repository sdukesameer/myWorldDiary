/**
 * The app-ness of the web app: the service worker, "install to home screen",
 * knowing when a new version has arrived, and the icon badge.
 *
 * Everything here is a progressive enhancement. A browser without a service
 * worker, without an install prompt or without badging still gets the full
 * diary; it just does not get the extras.
 */
import { useSyncExternalStore } from 'react'

/** Chrome's install event. Not in lib.dom yet. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * How this device can install the app.
 *
 *  - `installed`  already running as an installed app
 *  - `prompt`     Chrome/Edge/Android offered an install prompt we can trigger
 *  - `ios`        iPhone/iPad Safari: no API, only Share → Add to Home Screen
 *  - `manual`     a browser that can install from its own menu, or cannot at all
 */
export type InstallState = 'installed' | 'prompt' | 'ios' | 'manual'

interface PwaState {
  install: InstallState
  /** A new version of the app took over this page; a reload shows it. */
  updateReady: boolean
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    // iPadOS 13+ reports itself as a Mac; a Mac has no touch points.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

function computeInstall(): InstallState {
  if (isStandalone()) return 'installed'
  if (deferredPrompt) return 'prompt'
  if (isIOS()) return 'ios'
  return 'manual'
}

let state: PwaState = { install: 'manual', updateReady: false }

function emit(next: Partial<PwaState>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The install and update state, live. */
export function usePwa(): PwaState {
  return useSyncExternalStore(subscribe, () => state, () => state)
}

/**
 * Shows the browser's install dialog. Must be called from a tap.
 * Resolves to whether the app was installed.
 */
export async function promptInstall(): Promise<boolean> {
  const event = deferredPrompt
  if (!event) return false
  deferredPrompt = null
  await event.prompt()
  const { outcome } = await event.userChoice
  emit({ install: outcome === 'accepted' ? 'installed' : computeInstall() })
  return outcome === 'accepted'
}

const DISMISS_KEY = 'mwd-install-dismissed'

export function installNudgeDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1'
  } catch {
    return false
  }
}

export function dismissInstallNudge(): void {
  try {
    localStorage.setItem(DISMISS_KEY, '1')
  } catch {
    /* it comes back next visit; harmless */
  }
}

/**
 * Marks every notification read, once the app has been looked at: empties the
 * service worker's unread list (UNREAD_CACHE in public/sw.js) and clears the
 * number on the home-screen icon.
 */
export function clearBadge(): void {
  if ('caches' in window) void caches.delete('unread').catch(() => {})
  const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> }
  nav.clearAppBadge?.().catch(() => {})
}

/**
 * Wires everything up. Called once from main.tsx, *before* React renders —
 * `beforeinstallprompt` can fire very early, and a listener attached in a
 * component's effect would miss it.
 */
export function initPwa(): void {
  if (typeof window === 'undefined') return

  emit({ install: computeInstall() })

  window.addEventListener('beforeinstallprompt', (e) => {
    // Taking the event over stops Chrome's own mini-infobar, so the app can
    // offer install at a sensible moment instead (settings, the journal).
    e.preventDefault()
    deferredPrompt = e as BeforeInstallPromptEvent
    emit({ install: 'prompt' })
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    emit({ install: 'installed' })
  })

  clearBadge()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') clearBadge()
  })

  registerServiceWorker()
}

/**
 * Service worker registration.
 *
 * Dev is deliberately excluded: a caching worker in front of Vite's HMR makes
 * for very confusing debugging.
 */
function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return
  if (!('serviceWorker' in navigator)) return

  // A page that already had a worker, and then sees the controller change, has
  // just been taken over by a newer deploy. The first install also changes the
  // controller (from none), which must not be reported as an update.
  const hadController = Boolean(navigator.serviceWorker.controller)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) emit({ updateReady: true })
  })

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        // Check for a new version whenever the app comes back to the front, not
        // only on a cold start — an installed app can stay open for days.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => {})
        })
      })
      .catch((err) => {
        console.warn('[pwa] service worker registration failed', err)
      })
  })
}

/**
 * Drops the cached copy of the diary.
 *
 * Called on lock: the offline cache holds your places and notes, so it must not
 * outlive the session on a shared or lost device.
 */
export function clearCachedDiary(): void {
  navigator.serviceWorker?.controller?.postMessage({ type: 'clear-cache' })
}
