import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { beforeEach, describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../../../public/sw.js', import.meta.url), 'utf8')

/** Runs the real service worker against just enough of a browser to count. */
function browser() {
  const stores = new Map<string, Map<string, string>>()
  const state = { badge: 0, shown: 0, windows: [] as { visibilityState: string; url: string }[], onSetBadge: async () => {} }
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map())
      const store = stores.get(name)!
      return {
        match: async (at: string) => (store.has(at) ? new Response(store.get(at)) : undefined),
        put: async (at: string, r: Response) => void store.set(at, await r.text()),
      }
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  }

  /** A fresh worker each time, as when the browser stops and restarts it. */
  function start() {
    const handlers = new Map<string, (event: unknown) => void>()
    const self = {
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
      location: { origin: 'https://diary.test' },
      navigator: {
        setAppBadge: async (n: number) => {
          await state.onSetBadge()
          state.badge = n
        },
        clearAppBadge: async () => void (state.badge = 0),
      },
      registration: { showNotification: async () => void (state.shown += 1) },
      clients: { matchAll: async () => state.windows, openWindow: async () => null, claim: async () => {} },
    }
    vm.runInNewContext(source, { self, caches, Response, URL, Promise, Set, JSON })
    return async (type: string, event: object = {}) => {
      const waits: Promise<unknown>[] = []
      handlers.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) })
      await Promise.all(waits)
    }
  }
  return { state, caches, start }
}

const push = (tag: string) => ({ data: { json: () => ({ title: 't', body: 'b', url: '/journal', tag }) } })
const notification = (tag: string) => ({ notification: { tag, data: { url: '/' }, close: () => {} } })

describe('service worker: unread count on the app icon', () => {
  let b: ReturnType<typeof browser>
  beforeEach(() => {
    b = browser()
  })

  it('adds up across kinds of notification and worker restarts', async () => {
    await b.start()('push', push('mwd-on-this-day-2026-12-01'))
    expect(b.state.badge).toBe(1)
    await b.start()('push', push('mwd-monthly-2026-12'))
    expect(b.state.badge).toBe(2)
  })

  it('counts pushes that arrive together', async () => {
    const send = b.start()
    await Promise.all([send('push', push('a')), send('push', push('b')), send('push', push('c'))])
    expect(b.state.badge).toBe(3)
  })

  it('counts a replaced notification once', async () => {
    const send = b.start()
    await send('push', push('a'))
    await send('push', push('a'))
    expect(b.state.badge).toBe(1)
  })

  it('goes down when one is tapped or swiped away', async () => {
    const send = b.start()
    for (const tag of ['a', 'b', 'c']) await send('push', push(tag))
    await send('notificationclose', notification('a'))
    expect(b.state.badge).toBe(2)
    await send('notificationclick', notification('b'))
    expect(b.state.badge).toBe(1)
    await send('notificationclose', notification('c'))
    expect(b.state.badge).toBe(0)
  })

  it('starts again from one after the app has been opened', async () => {
    const send = b.start()
    await send('push', push('a'))
    await send('push', push('b'))
    // What clearBadge in src/lib/pwa.ts does.
    await b.caches.delete('unread')
    await send('push', push('c'))
    expect(b.state.badge).toBe(1)
  })

  it('shows but does not count one that arrives with the app on screen', async () => {
    b.state.windows = [{ visibilityState: 'visible', url: 'https://diary.test/' }]
    await b.start()('push', push('a'))
    expect(b.state).toMatchObject({ shown: 1, badge: 0 })
  })

  it('leaves nothing behind when the app is opened while a push is being counted', async () => {
    const send = b.start()
    await send('push', push('a'))
    // The worker has already seen no window, and is writing, as the app opens and
    // clears everything.
    const set = b.state.onSetBadge
    b.state.onSetBadge = async () => {
      b.state.onSetBadge = set
      b.state.windows = [{ visibilityState: 'visible', url: 'https://diary.test/' }]
      await b.caches.delete('unread')
    }
    await send('push', push('b'))
    expect(b.state.badge).toBe(0)
    b.state.windows = []
    await send('push', push('c'))
    expect(b.state.badge).toBe(1)
  })

  it('keeps the count when a new version of the app activates', async () => {
    const send = b.start()
    await send('push', push('a'))
    await send('activate')
    await send('push', push('b'))
    expect(b.state.badge).toBe(2)
  })
})
