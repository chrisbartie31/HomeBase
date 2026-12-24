// Items added on this phone that the server has not confirmed yet. They are kept
// on the phone so they survive closing the app, and sent when the server answers.
// iPhone web apps cannot do this in the background, so it happens while the app is open.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { isRemoving } from '../components/undo'
import { api, ApiError } from './client'
import { readSaved, saver } from './saved'

/** Each list has its own address on the server and its own saved copies on the phone. */
export type ListName = 'shopping' | 'thailand'

/** Who added it. It is only ever sent as this person, into this household. */
export type Owner = { userId: string; householdId: string }

type Entry = { name: string; quantity: string | null; note?: string | null }

export type Waiting = Owner & Entry & {
  clientId: string
  /** Why the server refused it for good. It is not sent again. */
  problem?: string
}

export type Sent = Entry & { id: string; addedBy: string; checked: boolean }

// Not under the saved-lists prefix: a session that runs out must not throw away
// what someone typed. Signing out does, through clearWaiting.
// Apart, because an app version from before the Thailand list sends all it finds under the first key to Shopping.
const KEYS: Record<ListName, string> = { shopping: 'homebase-waiting', thailand: 'homebase-waiting-thailand' }
const LISTS = Object.keys(KEYS) as ListName[]
const RETRY_MS = 5000
const TIMEOUT_MS = 60_000
/** The server has read the item and will never accept it. */
const REFUSED = [400, 413, 422]
/** Nothing else would get through either. */
const STOP = [0, 401, 403, 429]

/** Used only when the phone will not store anything. */
const unsaved = new Map<ListName, string>()
let sending = false
let inFlight = ''
const cancelled = new Set<string>()
/** clientId to the id the server gave it, for this run of the app. */
const sentIds = new Map<string, string>()
const listeners = new Set<() => void>()
const sentListeners = new Set<(list: ListName, item: Sent | undefined) => void>()

function raw(list: ListName) {
  const kept = unsaved.get(list)
  if (kept !== undefined) return kept
  try {
    return localStorage.getItem(KEYS[list]) ?? '[]'
  } catch {
    return '[]'
  }
}

function parse(value: string): Waiting[] {
  try {
    return JSON.parse(value) as Waiting[]
  } catch {
    return []
  }
}

const read = (list: ListName) => parse(raw(list))

function write(list: ListName, queue: Waiting[]) {
  try {
    if (queue.length) localStorage.setItem(KEYS[list], JSON.stringify(queue))
    else localStorage.removeItem(KEYS[list])
    unsaved.delete(list)
  } catch {
    unsaved.set(list, JSON.stringify(queue))
  }
  listeners.forEach((listener) => listener())
}

const drop = (list: ListName, clientId: string) => write(list, read(list).filter((w) => w.clientId !== clientId))

const mine = (owner: Owner) => (w: Waiting) => w.userId === owner.userId && w.householdId === owner.householdId

export function addWaiting(owner: Owner, list: ListName, name: string, quantity: string, note = '') {
  write(list, [
    ...read(list),
    {
      ...owner,
      clientId: crypto.randomUUID(),
      name: name.trim(),
      quantity: quantity.trim() || null,
      ...(note.trim() && { note: note.trim() }),
    },
  ])
  void send(owner)
}

export async function removeWaiting(list: ListName, clientId: string) {
  const id = sentIds.get(clientId)
  // It was sent while the Undo button was showing, so take it off the server's list.
  if (id) return api(`/api/${list}/${id}`, 'DELETE')
  if (inFlight === clientId) cancelled.add(clientId)
  drop(list, clientId)
}

export function clearWaiting() {
  unsaved.clear()
  cancelled.clear()
  sentIds.clear()
  LISTS.forEach((list) => write(list, []))
}

/** True for a list item that was waiting a moment ago and is now being removed. */
export const wasRemoved = (id: string, hidden: Set<string>) =>
  [...sentIds].some(([clientId, sentId]) => sentId === id && hidden.has(clientId))

/** The same before and after an item is sent, so its row stays one row on screen. */
export const rowKey = (id: string) => [...sentIds].find(([, sentId]) => sentId === id)?.[0] ?? id

/** Sends what is waiting, oldest first. Safe to call at any time. */
export async function send(owner: Owner) {
  if (sending) return
  sending = true
  const tried = new Set<string>()
  try {
    for (;;) {
      // Read again each time: items may have been added or removed meanwhile.
      const next = LISTS.flatMap((list) => read(list).map((item) => ({ list, item }))).find(
        ({ item: w }) => mine(owner)(w) && !w.problem && !tried.has(w.clientId) && !isRemoving(w.clientId),
      )
      if (!next) return
      const { list } = next
      const { clientId, name, quantity, note, userId, householdId } = next.item
      tried.add(clientId)
      inFlight = clientId

      const keep = saver(list)
      try {
        const reply = await api<{ id?: string; received?: boolean }>(
          `/api/${list}`,
          'POST',
          { name, quantity, note, clientId, userId, householdId },
          AbortSignal.timeout(TIMEOUT_MS),
        )
        // Anything else is not our server talking, such as a Wi-Fi sign-in page.
        if (!reply?.id && !reply?.received) continue

        let item: Sent | undefined
        if (reply.id && cancelled.has(clientId)) {
          await api(`/api/${list}/${reply.id}`, 'DELETE').catch(() => {})
        } else if (reply.id) {
          sentIds.set(clientId, reply.id)
          item = { id: reply.id, name, quantity, note, addedBy: 'you', checked: false }
          // Keep it in the saved list, in case the signal goes before the list reloads.
          const saved = readSaved<Sent[]>(list) ?? []
          if (!saved.some((i) => i.id === item!.id)) keep([...saved, item])
        }
        drop(list, clientId)
        sentListeners.forEach((listener) => listener(list, item))
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0
        if (REFUSED.includes(status)) {
          const problem = (e as ApiError).message
          write(list, read(list).map((w) => (w.clientId === clientId ? { ...w, problem } : w)))
        } else if (STOP.includes(status)) {
          return
        }
      }
    }
  } finally {
    inFlight = ''
    sending = false
  }
}

/** Tries again when the app opens, comes back into view or gets signal, and every few seconds. */
export function useSendWaiting(userId?: string, householdId?: string) {
  useEffect(() => {
    if (!userId || !householdId) return
    const again = () => {
      if (document.visibilityState === 'visible') void send({ userId, householdId })
    }
    again()
    const timer = setInterval(again, RETRY_MS)
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [userId, householdId])
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useWaiting(owner: Owner, list: ListName) {
  const value = useSyncExternalStore(subscribe, () => raw(list))
  const { userId, householdId } = owner
  return useMemo(() => parse(value).filter(mine({ userId, householdId })), [value, userId, householdId])
}

/** Calls onSent after the server takes an item for this list. */
export function useSent(list: ListName, onSent: (item: Sent | undefined) => void) {
  useEffect(() => {
    const heard = (to: ListName, item: Sent | undefined) => {
      if (to === list) onSent(item)
    }
    sentListeners.add(heard)
    return () => {
      sentListeners.delete(heard)
    }
  }, [list, onSent])
}
