// Items added and ticked on this phone that the server has not confirmed yet. They are
// kept on the phone so they survive closing the app, and sent when the server answers.
// iPhone web apps cannot do this in the background, so it happens while the app is open.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { isRemoving } from '../components/undo'
import { hold } from './busy'
import { api, ApiError, isOffline } from './client'
import { changer, LISTS, loadList, type Item, type ListName } from './lists'
import { readSaved, savedIsKept, watchSaved } from './saved'

/** Who did it. It is only ever sent as this person, into this household. */
export type Owner = { userId: string; householdId: string }

export type Waiting = Owner & {
  clientId: string
  name: string
  quantity: string | null
  note?: string | null
  /** Why the server refused it for good. It is not sent again. */
  problem?: string
}

/** How an item should end up, however many times it was tapped. */
export type Tick = Owner & {
  list: ListName
  /** The item's id, or its clientId while the item itself is still waiting. */
  id: string
  checked: boolean
  /** It may have reached the server, even if no reply came back. */
  tried?: boolean
}

// Not under the saved-lists prefix: a session that runs out must not throw away
// what someone typed or ticked. Signing out does, through clearWaiting.
// Apart, because an app version from before the Thailand list sends all it finds under the first key to Shopping.
const KEYS: Record<ListName, string> = { shopping: 'homebase-waiting', thailand: 'homebase-waiting-thailand' }
const TICKS = 'homebase-ticks'
const RETRY_MS = 5000
/** The server has read the item and will never accept it. */
const REFUSED = [400, 413, 422]
/** Nothing else would get through either. */
const STOP = [0, 401, 403, 429]
/** The server does not know this phone as the person who did it. */
const NOT_THEM = [401, 403]

/** Used only when the phone will not store anything. */
const unsaved = new Map<string, string>()
let sending = false
let latest = Promise.resolve(false)
let inFlight = ''
/** Removed while on its way to the server. A reload has to wait until it is taken off there too. */
const cancelled = new Map<string, () => void>()
/** clientId to the id the server gave it, for this run of the app. */
const sentIds = new Map<string, string>()
const listeners = new Set<() => void>()
const sentListeners = new Set<(list: ListName) => void>()

function raw(key: string) {
  const kept = unsaved.get(key)
  if (kept !== undefined) return kept
  try {
    return localStorage.getItem(key) ?? '[]'
  } catch {
    return '[]'
  }
}

function parse<T>(value: string): T[] {
  try {
    return JSON.parse(value) as T[]
  } catch {
    return []
  }
}

const read = (list: ListName) => parse<Waiting>(raw(KEYS[list]))
const readTicks = () => parse<Tick>(raw(TICKS))

function store(key: string, queue: unknown[]) {
  try {
    if (queue.length) localStorage.setItem(key, JSON.stringify(queue))
    else localStorage.removeItem(key)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, JSON.stringify(queue))
  }
  listeners.forEach((listener) => listener())
}

const write = (list: ListName, queue: Waiting[]) => store(KEYS[list], queue)
const drop = (list: ListName, clientId: string) => write(list, read(list).filter((w) => w.clientId !== clientId))

const mine = (owner: Owner) => (w: Owner) => w.userId === owner.userId && w.householdId === owner.householdId
const same = (a: Tick) => (b: Tick) => mine(a)(b) && a.list === b.list && a.id === b.id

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

/** Ticks or unticks an item, whether or not the server has heard of it yet. */
export function setTick(owner: Owner, list: ListName, id: string, checked: boolean) {
  const tick: Tick = { ...owner, list, id, checked }
  const ticks = readTicks()
  const before = ticks.find(same(tick))
  const others = ticks.filter((t) => !same(tick)(t))
  const onServer = readSaved<Item[]>(list)?.find((i) => i.id === id)?.checked ?? false
  // A tick taken back before it could go anywhere changes nothing, so it can't undo someone else's.
  const undone = !before?.tried && onServer === checked
  store(TICKS, undone ? others : [...others, { ...tick, ...(before?.tried && { tried: true }) }])
  void send(owner)
}

const dropTick = (tick: Tick) => store(TICKS, readTicks().filter((t) => !same(tick)(t)))

export async function removeWaiting(list: ListName, clientId: string) {
  const id = sentIds.get(clientId)
  // It was sent while the Undo button was showing, so take it off the server's list.
  if (id) return api(`/api/${list}/${id}`, 'DELETE')
  if (inFlight === clientId && !cancelled.has(clientId)) cancelled.set(clientId, hold())
  store(TICKS, readTicks().filter((t) => t.id !== clientId))
  drop(list, clientId)
}

/** Forgets what this person has not sent. Someone else whose session ran out on this phone keeps theirs. */
export function clearWaiting(userId: string) {
  cancelled.forEach((release) => release())
  cancelled.clear()
  sentIds.clear()
  LISTS.forEach((list) => write(list, read(list).filter((w) => w.userId !== userId)))
  store(TICKS, readTicks().filter((t) => t.userId !== userId))
}

/** What the server calls an item, once it has it. */
export const serverId = (id: string) => sentIds.get(id) ?? id

/** True for a list item that was waiting a moment ago and is now being removed. */
export const wasRemoved = (id: string, hidden: Set<string>) =>
  [...sentIds].some(([clientId, sentId]) => sentId === id && hidden.has(clientId))

/** The same before and after an item is sent, so its row stays one row on screen. */
export const rowKey = (id: string) => [...sentIds].find(([, sentId]) => sentId === id)?.[0] ?? id

/** Returns the error, if there was one. */
async function sendAdd(list: ListName, { clientId, name, quantity, note, userId, householdId }: Waiting) {
  inFlight = clientId
  const change = changer(list)
  try {
    const reply = await api<{ id?: string; received?: boolean }>(
      `/api/${list}`,
      'POST',
      { name, quantity, note, clientId, userId, householdId },
      true,
    )
    // Anything else is not our server talking.
    if (!reply?.id && !reply?.received) return
    const { id } = reply

    if (id && cancelled.has(clientId)) {
      await api(`/api/${list}/${id}`, 'DELETE').catch(() => {})
    } else if (id) {
      sentIds.set(clientId, id)
      // A tick made while it waited can go now.
      store(TICKS, readTicks().map((t) => (t.id === clientId ? { ...t, id } : t)))
      // Keep it in the saved list, in case the signal goes before the list reloads.
      change((items) => [...items.filter((i) => i.id !== id), { id, name, quantity, note, addedBy: 'you', checked: false }])
    }
    drop(list, clientId)
    sentListeners.forEach((listener) => listener(list))
  } catch (e) {
    if (e instanceof ApiError && e.explained && REFUSED.includes(e.status))
      write(list, read(list).map((w) => (w.clientId === clientId ? { ...w, problem: e.message } : w)))
    return e
  } finally {
    inFlight = ''
    cancelled.get(clientId)?.()
    cancelled.delete(clientId)
  }
}

/** Returns the error, if there was one. */
async function sendTick(tick: Tick) {
  const { list, id, checked, userId, householdId } = tick
  // In airplane mode it certainly stays here, so it can still be taken back.
  if (!isOffline()) store(TICKS, readTicks().map((t) => (same(tick)(t) ? { ...t, tried: true } : t)))
  const change = changer(list)
  try {
    // Only the tick, so what others changed about the item stays.
    await api(`/api/${list}/${id}`, 'PATCH', { checked, userId, householdId }, true)
    change((items) => items.map((i) => (i.id === id ? { ...i, checked } : i)))
    // It may have been tapped again meanwhile. Then the newer one still has to go.
    if (readTicks().find(same(tick))?.checked === checked) dropTick(tick)
  } catch (e) {
    // Someone has removed the item, so there is nothing left to tick.
    if (e instanceof ApiError && e.status === 404 && e.explained) {
      change((items) => items.filter((i) => i.id !== id))
      dropTick(tick)
    }
    return e
  }
}

async function sendAll(owner: Owner) {
  sending = true
  const tried = new Set<string>()
  const touched = new Set<ListName>()
  const first = (key: string) => !tried.has(key) && Boolean(tried.add(key))
  try {
    for (;;) {
      // Read again each time: more may have been added, ticked or removed meanwhile.
      const adds = LISTS.flatMap((list) => read(list).filter(mine(owner)).map((item) => ({ list, item })))
      const add = adds.find(({ item: w }) => !w.problem && !isRemoving(w.clientId) && first(w.clientId))
      // An item has to get there before its tick can.
      const tick = add
        ? undefined
        : readTicks().find((t) => mine(owner)(t) && !adds.some(({ item }) => item.clientId === t.id) && first(`${t.id} ${t.checked}`))
      if (!add && !tick) return false

      const error = await (add ? sendAdd(add.list, add.item) : sendTick(tick!))
      const status = error === undefined ? 200 : error instanceof ApiError ? error.status : 0
      if (STOP.includes(status)) return NOT_THEM.includes(status)
      if (status < 500) touched.add((add ?? tick!).list)
    }
  } finally {
    sending = false
    touched.forEach((list) => void loadList(list).catch(() => {}))
  }
}

/**
 * Sends what is waiting: added items first, then ticks. Safe to call at any time.
 * Resolves to true if the server wants to know who this is first.
 */
export function send(owner: Owner) {
  if (!sending) latest = sendAll(owner)
  return latest
}

/** Tries again when the app opens, comes back into view or gets signal, and every few seconds. */
export function useSendWaiting(userId: string | undefined, householdId: string | undefined, onNotThem: () => void) {
  useEffect(() => {
    if (!userId || !householdId) return
    let stopped = false
    const again = () => {
      if (document.visibilityState !== 'visible') return
      void send({ userId, householdId }).then((notThem) => {
        if (notThem && !stopped) onNotThem()
      })
    }
    again()
    const timer = setInterval(again, RETRY_MS)
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      stopped = true
      clearInterval(timer)
      window.removeEventListener('online', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [userId, householdId, onNotThem])
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const watchKept = (listener: () => void) => {
  const stops = [subscribe(listener), watchSaved(listener)]
  return () => stops.forEach((stop) => stop())
}

/** False while something would be lost by closing the app, because the phone would not store it. */
export const useAllKept = () => useSyncExternalStore(watchKept, () => unsaved.size === 0 && savedIsKept())

/** Items added on this phone that the server does not have yet. */
export function useWaiting({ userId, householdId }: Owner, list: ListName) {
  const value = useSyncExternalStore(subscribe, () => raw(KEYS[list]))
  return useMemo(() => parse<Waiting>(value).filter(mine({ userId, householdId })), [value, userId, householdId])
}

/** Unsent ticks for one list: item id to whether it is ticked. */
export function useTicks({ userId, householdId }: Owner, list: ListName) {
  const value = useSyncExternalStore(subscribe, () => raw(TICKS))
  return useMemo(
    () =>
      new Map(
        parse<Tick>(value)
          .filter((t) => t.list === list && mine({ userId, householdId })(t))
          .map((t) => [t.id, t.checked]),
      ),
    [value, list, userId, householdId],
  )
}

export const hasTick = (owner: Owner, list: ListName, ids: string[]) =>
  readTicks().some((t) => mine(owner)(t) && t.list === list && ids.includes(t.id))

/** How many items have something to send. One both added and ticked here counts once. */
export function countUnsent(owner: Owner) {
  const adds = LISTS.flatMap(read).filter(mine(owner))
  const ticks = readTicks().filter((t) => mine(owner)(t) && !adds.some((w) => w.clientId === t.id))
  return adds.filter((w) => !w.problem).length + ticks.length
}

export const useUnsentCount = (owner: Owner) => useSyncExternalStore(subscribe, () => countUnsent(owner))

/** Calls onSent after the server takes an item added to this list. */
export function useSent(list: ListName, onSent: () => void) {
  useEffect(() => {
    const heard = (to: ListName) => {
      if (to === list) onSent()
    }
    sentListeners.add(heard)
    return () => {
      sentListeners.delete(heard)
    }
  }, [list, onSent])
}
