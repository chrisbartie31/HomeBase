// Photos of what is wanted, kept on the phone so they show with no signal.
// The lists only say which photos there are. Deleted on sign out, like the lists.
import { useEffect, useSyncExternalStore } from 'react'
import { api } from './client'

/** sw.js knows this name too, so that updating the app does not delete them. */
const CACHE = 'homebase-photos'
const TIMEOUT_MS = 60_000

const address = (id: string) => `/api/thailand/photos/${id}`

let session = 0
/** Photos ready to draw in this run of the app. */
const urls = new Map<string, string>()
const asked = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
let wanted: string[] = []
let keeping = false

// Missing on a page without https, and some browsers refuse it. Photos then need a connection.
const store = async () => {
  try {
    return await caches.open(CACHE)
  } catch {
    return undefined
  }
}

/** From the phone if it is there, or else from the server. */
async function get(id: string) {
  const during = session
  const cache = await store()
  const saved = await cache?.match(address(id))
  if (saved) return saved.blob()

  const response = await fetch(address(id), { signal: AbortSignal.timeout(TIMEOUT_MS) })
  // Anything else is an error, or not our server talking, such as a Wi-Fi sign-in page.
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error('No photo')
  const photo = await response.blob()
  if (during === session) await keep(id, photo)
  return photo
}

const keep = async (id: string, photo: Blob) =>
  (await store())?.put(address(id), new Response(photo, { headers: { 'content-type': 'image/jpeg' } })).catch(() => {})

function show(id: string, photo: Blob) {
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(photo))
  listeners.forEach((listener) => listener())
}

function open(id: string) {
  if (urls.has(id) || asked.has(id)) return
  const during = session
  const opening = get(id)
    .then((photo) => {
      if (during === session) show(id, photo)
    })
    // It is asked for again when the list next loads.
    .catch(() => {})
    .finally(() => asked.delete(id))
  asked.set(id, opening)
}

/** Saves these photos on the phone and deletes the rest. Called whenever the list has loaded. */
export async function keepPhotos(ids: string[]) {
  wanted = ids
  waitingToShow.forEach((id) => open(id))
  if (keeping) return
  keeping = true
  try {
    const cache = await store()
    if (!cache) return
    // The list may load again meanwhile, so look at what is wanted each time.
    for (let done = new Set<string>(); ; ) {
      const next = wanted.find((id) => !done.has(id))
      if (!next) break
      done.add(next)
      await asked.get(next)
      if (!(await cache.match(address(next)))) await get(next).catch(() => {})
    }
    const listed = new Set(wanted.map(address))
    for (const request of await cache.keys())
      if (!listed.has(new URL(request.url).pathname)) await cache.delete(request)
  } catch {
    // The next load tries again.
  } finally {
    keeping = false
  }
}

export function clearPhotos() {
  session++
  wanted = []
  urls.forEach((url) => URL.revokeObjectURL(url))
  urls.clear()
  try {
    void caches.delete(CACHE).catch(() => {})
  } catch {
    // Nothing could have been saved.
  }
}

/** On screen, but not on this phone yet. */
const waitingToShow = new Set<string>()

/** An address to draw the photo from, once this phone has it. */
export function usePhoto(id: string) {
  const url = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => urls.get(id),
  )
  useEffect(() => {
    if (url) return
    waitingToShow.add(id)
    open(id)
    return () => {
      waitingToShow.delete(id)
    }
  }, [id, url])
  return url
}

/** Resolves to the photo's id once the server has it. */
export async function sendPhoto(itemId: string, photo: Blob) {
  const during = session
  const id = crypto.randomUUID()
  await api(`/api/thailand/${itemId}/photos/${id}`, 'PUT', photo)
  if (during === session) {
    await keep(id, photo)
    show(id, photo)
  }
  return id
}

export const deletePhoto = (id: string) => api(address(id), 'DELETE')
