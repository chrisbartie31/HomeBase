// Keeps a copy of the app on the phone so it opens at once, even while the
// server is still waking up. Only the app itself is kept, never data.
const CACHE = 'homebase-shell-v1'
// Filled by the app itself, see api/photos.ts. Left alone here, so an update keeps them.
const PHOTOS = 'homebase-photos'

// A sign-in or holding page must never be saved as part of the app, or it could not open offline.
const isFile = (response) => response.ok && !(response.headers.get('content-type') ?? '').includes('html')

// Long enough for the server to wake up, and for a slow connection to bring the files.
const PAGE_MS = 60_000
const FILES_MS = 150_000

let saving

/** Saves the newest version. Resolves to its files, or rejects and leaves the saved copy as it was. */
function saveShell() {
  // Opening the app and asking for a new version often come together. One download does for both.
  saving ??= download().finally(() => (saving = undefined))
  return saving
}

async function download() {
  const cache = await caches.open(CACHE)
  const page = await fetch('/', { cache: 'reload', signal: AbortSignal.timeout(PAGE_MS) })
  // A browser refuses to open the app from a redirected answer.
  if (!page.ok || page.redirected) throw new Error('Not the app')
  const html = await page.clone().text()
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
  // A sign-in or holding page must never replace the app.
  if (!html.includes('id="root"') || !files.some((file) => file.endsWith('.js'))) throw new Error('Not the app')
  // Only new files are downloaded, and the page is saved after them so it never points at a missing one.
  await Promise.all(
    files.map(async (file) => {
      if (await cache.match(file)) return
      const response = await fetch(file, { signal: AbortSignal.timeout(FILES_MS) })
      if (!isFile(response)) throw new Error('Not the app')
      await cache.put(file, response)
    }),
  )
  await cache.put('/', page)
  // Files of older versions stay, because a page that is still open may need them.
  return files
}

// The app asks whether there is a newer version, see api/version.ts.
self.addEventListener('message', (event) => {
  if (!event.data?.check) return
  const [port] = event.ports
  event.waitUntil(
    saveShell().then(
      (files) => port.postMessage({ files }),
      () => port.postMessage({}),
    ),
  )
})

self.addEventListener('install', (event) => {
  event.waitUntil(saveShell().catch(() => {}).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PHOTOS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return

  // Opening the app: show the saved copy now, and refresh it for next time.
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const saved = await cache.match('/')
        const fresh = saveShell().catch(() => {})
        if (saved) {
          event.waitUntil(fresh)
          return saved
        }
        return fetch(request)
      }),
    )
    return
  }

  // Built files have a new name whenever they change, so a saved one is always right.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const saved = await cache.match(request)
        if (saved) return saved
        const response = await fetch(request)
        if (isFile(response)) cache.put(request, response.clone())
        return response
      }),
    )
  }
})

// Shows notifications, even when HomeBase is closed.
self.addEventListener('push', (event) => {
  const notice = event.data ? event.data.json() : {}
  // iPhones require every push to show something.
  event.waitUntil(
    self.registration.showNotification(notice.title || 'HomeBase', {
      body: notice.body,
      icon: '/icon-192.png',
      data: { tab: notice.tab },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const tab = event.notification.data?.tab
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (windows) => {
      if (windows.length === 0) return self.clients.openWindow(tab ? `/?tab=${tab}` : '/')
      windows[0].postMessage({ tab })
      return windows[0].focus()
    }),
  )
})
