/**
 * Service worker registration.
 *
 * Dev is deliberately excluded: a caching worker in front of Vite's HMR makes
 * for very confusing debugging.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return
  if (!('serviceWorker' in navigator)) return

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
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
