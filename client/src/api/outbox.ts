// Items added on this phone that the server has not confirmed yet. They are kept
// on the phone so they survive closing the app, and sent when the server answers.
// iPhone web apps cannot do this in the background, so it happens while the app is open.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { isRemoving } from '../components/undo'
import { api, ApiError } from './client'
import { readSaved, saver } from './saved'

/** Who added it. It is only ever sent as this person, into this household. */
export type Owner = { userId: string; householdId: string }

export type Waiting = Owner & {
  clientId: string
  name: string
  quantity: string | null
  /** Why the server refused it for good. It is not sent again. */
  problem?: string
}

export type Sent = { id: string; name: string; quantity: string | null; addedBy: string; checked: boolean }

// Not under the saved-lists prefix: a session that runs out must not throw away
// what someone typed. Signing out does, through clearWaiting.
const KEY = 'homebase-waiting'
const RETRY_MS = 5000
const TIMEOUT_MS = 60_000
/** The server has read the item and will never accept it. */
const REFUSED = [400, 413, 422]
/** Nothing else would get through either. */
const STOP = [0, 401, 403, 429]

/** Used only when the phone will not store anything. */
let unsaved: string | undefined
let sending = false
let inFlight = ''
const cancelled = new Set<string>()
/** clientId to the id the server gave it, for this run of the app. */
const sentIds = new Map<string, string>()
const listeners = new Set<() => void>()
const sentListeners = new Set<(item: Sent | undefined) => void>()

function raw() {
  if (unsaved !== undefined) return unsaved
  try {
    return localStorage.getItem(KEY) ?? '[]'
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

const read = () => parse(raw())

function write(queue: Waiting[]) {
  try {
    if (queue.length) localStorage.setItem(KEY, JSON.stringify(queue))
    else localStorage.removeItem(KEY)
    unsaved = undefined
  } catch {
    unsaved = JSON.stringify(queue)
  }
  listeners.forEach((listener) => listener())
}

const drop = (clientId: string) => write(read().filter((w) => w.clientId !== clientId))

const mine = (owner: Owner) => (w: Waiting) => w.userId === owner.userId && w.householdId === owner.householdId

export function addWaiting(owner: Owner, name: string, quantity: string) {
  write([
    ...read(),
    { ...owner, clientId: crypto.randomUUID(), name: name.trim(), quantity: quantity.trim() || null },
  ])
  void send(owner)
}

export async function removeWaiting(clientId: string) {
  const id = sentIds.get(clientId)
  // It was sent while the Undo button was showing, so take it off the server's list.
  if (id) return api(`/api/shopping/${id}`, 'DELETE')
  if (inFlight === clientId) cancelled.add(clientId)
  drop(clientId)
}

export function clearWaiting() {
  unsaved = undefined
  cancelled.clear()
  sentIds.clear()
  write([])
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
      const next = read()
        .filter(mine(owner))
        .find((w) => !w.problem && !tried.has(w.clientId) && !isRemoving(w.clientId))
      if (!next) return
      tried.add(next.clientId)
      inFlight = next.clientId

      const keep = saver('shopping')
      const { clientId, name, quantity, userId, householdId } = next
      try {
        const reply = await api<{ id?: string; received?: boolean }>(
          '/api/shopping',
          'POST',
          { name, quantity, clientId, userId, householdId },
          AbortSignal.timeout(TIMEOUT_MS),
        )
        // Anything else is not our server talking, such as a Wi-Fi sign-in page.
        if (!reply?.id && !reply?.received) continue

        let item: Sent | undefined
        if (reply.id && cancelled.has(clientId)) {
          await api(`/api/shopping/${reply.id}`, 'DELETE').catch(() => {})
        } else if (reply.id) {
          sentIds.set(clientId, reply.id)
          item = { id: reply.id, name, quantity, addedBy: 'you', checked: false }
          // Keep it in the saved list, in case the signal goes before the list reloads.
          const saved = readSaved<Sent[]>('shopping') ?? []
          if (!saved.some((i) => i.id === item!.id)) keep([...saved, item])
        }
        drop(clientId)
        sentListeners.forEach((listener) => listener(item))
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0
        if (REFUSED.includes(status)) {
          const problem = (e as ApiError).message
          write(read().map((w) => (w.clientId === clientId ? { ...w, problem } : w)))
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

export function useWaiting(owner: Owner) {
  const value = useSyncExternalStore(subscribe, raw)
  const { userId, householdId } = owner
  return useMemo(() => parse(value).filter(mine({ userId, householdId })), [value, userId, householdId])
}

/** Calls onSent after the server takes an item. */
export function useSent(onSent: (item: Sent | undefined) => void) {
  useEffect(() => {
    sentListeners.add(onSent)
    return () => {
      sentListeners.delete(onSent)
    }
  }, [onSent])
}
