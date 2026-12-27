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
const VERSION = 'v5'
const SHELL_CACHE = `mwd-shell-${VERSION}`
const DATA_CACHE = `mwd-data-${VERSION}`

/**
 * Which notifications have not been looked at yet: one JSON list of their tags.
 *
 * No `mwd-` prefix, so the activate handler leaves it alone and a deploy does not
 * reset the count. src/lib/pwa.ts deletes it by this name when the app is opened.
 */
const UNREAD_CACHE = 'unread'
const UNREAD_ENTRY = '/__unread'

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
 * A reminder from the server (Web Push), sent by netlify/functions/push-daily.ts.
 *
 * The payload arrives already decrypted by the browser. Everything in it is
 * treated as untrusted display text: it is only ever put into the notification,
 * never into a page, and its URL is checked again on tap.
 */
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }

  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 120) : 'My World Diary'
  const options = {
    body: typeof data.body === 'string' ? data.body.slice(0, 400) : '',
    icon: '/icon-192.png',
    badge: '/favicon-32.png',
    tag: typeof data.tag === 'string' ? data.tag.slice(0, 80) : 'mwd',
    renotify: false,
    data: { url: safePath(data.url) },
  }

  event.waitUntil(Promise.all([self.registration.showNotification(title, options), markUnread(options.tag)]))
})

/** Counts a notification, unless the app is on screen as it arrives. */
async function markUnread(tag) {
  if (await onScreen()) return
  await updateUnread((tags) => tags.add(tag))
}

async function onScreen() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  return windows.some((w) => w.visibilityState === 'visible')
}

let unreadQueue = Promise.resolve()

/**
 * Changes the unread list and puts its size on the app icon.
 *
 * Kept as tags rather than a number, because a notification that replaces an
 * earlier one with the same tag is still only one. Kept in a cache rather than a
 * variable, because the browser stops this worker between pushes. And queued,
 * because two pushes arriving together would otherwise both read the same list.
 */
function updateUnread(change) {
  unreadQueue = unreadQueue
    .then(async () => {
      const cache = await caches.open(UNREAD_CACHE)
      const saved = await cache.match(UNREAD_ENTRY)
      const tags = new Set(saved ? await saved.json() : [])
      change(tags)
      await cache.put(UNREAD_ENTRY, new Response(JSON.stringify([...tags])))
      if (tags.size) await self.navigator.setAppBadge?.(tags.size)
      else await self.navigator.clearAppBadge?.()
      // The app may have been opened, and have cleared all this, while the lines
      // above were writing it back. Nothing is unread while you are looking at it.
      if (tags.size && (await onScreen())) {
        await caches.delete(UNREAD_CACHE)
        await self.navigator.clearAppBadge?.()
      }
    })
    // The number is a nicety: it must never stop a notification from working.
    .catch(() => {})
  return unreadQueue
}

/** Swiped away counts as read. Not every browser reports this. */
self.addEventListener('notificationclose', (event) => {
  event.waitUntil(updateUnread((tags) => tags.delete(event.notification.tag)))
})

/** Only a path on this site; anything else (another origin, javascript:) is home. */
function safePath(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return '/'
  try {
    const resolved = new URL(url, self.location.origin)
    return resolved.origin === self.location.origin ? resolved.pathname + resolved.search : '/'
  } catch {
    return '/'
  }
}

/**
 * Tapping a notification opens the place it was about.
 *
 * An already-open window is focused and navigated rather than a second one being
 * opened, which is what stops a week of reminders leaving seven tabs behind.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = safePath(event.notification.data?.url)

  event.waitUntil(updateUnread((tags) => tags.delete(event.notification.tag)))
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          return client.focus().then((c) => (c && 'navigate' in c ? c.navigate(url) : undefined))
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})

/**
 * The browser rotated this device's push subscription (rare, but it happens on
 * key rotation). Re-subscribe with the same server key and tell the server, so
 * reminders keep arriving without the user having to toggle anything.
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  const old = event.oldSubscription
  const key = old && old.options && old.options.applicationServerKey
  if (!key) return
  const post = (path, body) =>
    fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  event.waitUntil(
    (async () => {
      // Carry this device's settings (hour, time zone, which reminders) over to
      // the new subscription instead of resetting them to the defaults.
      const before = await post('/api/push/device', { endpoint: old.endpoint })
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}))
      const sub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      })
      const json = sub.toJSON()
      await post('/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys, ...(before.prefs || {}) })
      await post('/api/push/unsubscribe', { endpoint: old.endpoint })
    })().catch(() => {}),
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
