// The shared lists as the server last gave them. What is on screen is this saved
// copy with the phone's unsent ticks on top, so a refresh can never undo a tick.
import { useEffect, useSyncExternalStore } from 'react'
import { api, ApiError } from './client'
import { keepPhotos } from './photos'
import { readSaved, saver, useSaved, watchSaved } from './saved'

/** Each list has its own address on the server and its own saved copies on the phone. */
export type ListName = 'shopping' | 'thailand'

export type Item = { id: string; name: string; quantity: string | null; note?: string | null; addedBy: string; checked: boolean; photos?: string[] }

export const LISTS: ListName[] = ['shopping', 'thailand']

let asked = 0
/** The newest request already shown for each list. Replies can arrive out of order. */
const shown: Record<ListName, number> = { shopping: 0, thailand: 0 }
const answered = new Set<ListName>()

export async function loadList(list: ListName) {
  const request = ++asked
  const keep = saver(list)
  const items = await api<Item[]>(`/api/${list}`)
  if (!Array.isArray(items)) throw new ApiError(0, 'Cannot reach HomeBase. Check your connection.')
  if (request <= shown[list]) return
  shown[list] = request
  answered.add(list)
  keep(items)
  if (list === 'thailand') void keepPhotos(items.flatMap((i) => i.photos ?? []))
}

/**
 * Call before sending a change. The function it returns records it once the server has
 * confirmed it. Lists asked for before that are out of date, so they are ignored.
 */
export function changer(list: ListName) {
  const keep = saver(list)
  return (change: (items: Item[]) => Item[]) => {
    shown[list] = asked
    keep(change(readSaved<Item[]>(list) ?? []))
  }
}

export const useList = (list: ListName) => ({
  items: useSaved<Item[]>(list),
  /** False while only the phone's saved copy is showing. */
  answered: useSyncExternalStore(watchSaved, () => answered.has(list)),
})

/** Keeps every list ready for having no signal, also the ones not on screen. */
export function useKeepLists(ready: boolean) {
  useEffect(() => {
    if (!ready) return
    const keep = () => {
      if (document.visibilityState === 'visible') LISTS.forEach((list) => void loadList(list).catch(() => {}))
    }
    keep()
    window.addEventListener('online', keep)
    document.addEventListener('visibilitychange', keep)
    return () => {
      window.removeEventListener('online', keep)
      document.removeEventListener('visibilitychange', keep)
    }
  }, [ready])
}
