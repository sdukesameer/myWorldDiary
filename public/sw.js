/**
 * Service worker: makes the app open instantly from the home screen and still
 * show your map with no signal.
 *
 * Caching policy, and why each is what it is:
 *  - App shell      network-first, cache fallback. A new deploy is picked up
 *                   immediately when online; offline still boots.
 *  - Hashed assets  cache-first. The filename changes on every build, so a
 *                   cached one can never be stale.
 *  - /api/atlas     network-first, cache fallback. This is the only API
 *                   response cached — it makes your places, dates and notes
 *                   readable offline. It holds personal data, so it is wiped
 *                   on lock (see the 'clear-cache' message below).
 *  - Map tiles      NOT intercepted. See the note in the fetch handler.
 *  - Everything else (login, mutations, geocoding) is never cached.
 */

// Bumped whenever SHELL_ASSETS changes: the activate handler deletes every
// cache whose name does not end in the current version, which is what evicts a
// previous build's shell instead of leaving it to shadow the new one.
const VERSION = 'v3'
const SHELL_CACHE = `mwd-shell-${VERSION}`
const DATA_CACHE = `mwd-data-${VERSION}`

const SHELL_ASSETS = [
  '/',
  '/icon.svg',
  '/favicon.ico',
  '/favicon-32.png',
  '/manifest.webmanifest',
  '/apple-touch-icon.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // A single missing asset must not abort the whole install.
      .then((cache) => Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('mwd-') && !k.endsWith(VERSION))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

/** Locking the diary must also remove the cached copy of its contents. */
self.addEventListener('message', (event) => {
  if (event.data?.type === 'clear-cache') {
    event.waitUntil(caches.delete(DATA_CACHE))
  }
})

/**
 * Tapping an "on this day" notification opens the place it was about.
 *
 * An already-open window is focused and navigated rather than a second one being
 * opened, which is what stops a week of reminders leaving seven tabs behind.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url ?? '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(self.location.origin)) {
          return client.focus().then(() => client.navigate(url))
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})

async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request)
    if (response.ok) {
      const cache = await caches.open(cacheName)
      cache.put(request, response.clone())
    }
    return response
  } catch (err) {
    const cached = await caches.match(request)
    if (cached) return cached
    throw err
  }
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request)
  if (cached) return cached

  const response = await fetch(request)
  if (response.ok) {
    const cache = await caches.open(cacheName)
    await cache.put(request, response.clone())
  }
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)

  // Map tiles are deliberately NOT intercepted.
  //
  // MapLibre aborts in-flight tile requests constantly as you pan and zoom.
  // Routed through a worker, those aborts surface to the page as generic
  // network failures rather than AbortErrors, and MapLibre stops requesting
  // deeper tiles — measured behaviour was the basemap freezing at zoom 4, so
  // pinching into a city showed a blank landmass. Offline tiles are a
  // nice-to-have; a working map is not. Do not add this back without
  // re-testing a deep zoom.
  if (url.origin !== self.location.origin) return

  if (url.pathname === '/api/atlas') {
    event.respondWith(networkFirst(request, DATA_CACHE))
    return
  }

  // Auth and mutations must always hit the network.
  if (url.pathname.startsWith('/api/')) return

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request, SHELL_CACHE))
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      networkFirst(request, SHELL_CACHE).catch(
        async () => (await caches.match('/')) ?? Response.error(),
      ),
    )
    return
  }

  event.respondWith(networkFirst(request, SHELL_CACHE))
})
