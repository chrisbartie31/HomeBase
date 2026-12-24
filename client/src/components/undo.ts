import { useSyncExternalStore } from 'react'

// Removing something hides it at once and shows an Undo toast. The real delete
// only goes to the server when the toast runs out, so Undo is always safe.
// This lives outside React so a pending delete survives switching tabs.

export type Removal = {
  id: number
  itemIds: string[]
  label: string
  commit: () => Promise<unknown>
  /** What to say if commit rejects. The items show again by themselves. */
  failed?: string
}

export const UNDO_MS = 5000

let pending: Removal[] = []
let committing = new Set<string>()
// Stays until it is read, as the removal may have failed on another tab or in the background.
let failure = ''
let snapshot = { toast: undefined as Removal | undefined, failure, hidden: new Set<string>() }
let nextId = 0
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const listeners = new Set<() => void>()

function emit() {
  snapshot = {
    toast: pending[pending.length - 1],
    failure,
    hidden: new Set([...pending.flatMap((p) => p.itemIds), ...committing]),
  }
  listeners.forEach((listener) => listener())
}

function finish(id: number) {
  const removal = pending.find((p) => p.id === id)
  if (!removal) return
  clearTimeout(timers.get(id))
  timers.delete(id)
  pending = pending.filter((p) => p.id !== id)
  // Stay hidden until the server has answered, so the item doesn't flash back.
  removal.itemIds.forEach((itemId) => committing.add(itemId))
  emit()
  void removal
    .commit()
    .catch(() => {
      failure = removal.failed ?? failure
    })
    .finally(() => {
      removal.itemIds.forEach((itemId) => committing.delete(itemId))
      emit()
    })
}

/** Several items given together share one toast, one Undo and one commit. */
export function removeWithUndo(items: string | string[], label: string, commit: () => Promise<unknown>, failed?: string) {
  const id = nextId++
  failure = ''
  pending = [...pending, { id, itemIds: [items].flat(), label, commit, failed }]
  timers.set(id, setTimeout(() => finish(id), UNDO_MS))
  emit()
}

export const isRemoving = (itemId: string) => pending.some((p) => p.itemIds.includes(itemId))

export function undoRemoval(id: number) {
  clearTimeout(timers.get(id))
  timers.delete(id)
  pending = pending.filter((p) => p.id !== id)
  emit()
}

/** Says why something could not be done, on whichever screen is showing. */
export function showFailure(text: string) {
  failure = text
  emit()
}

export const dismissFailure = () => showFailure('')

// Leaving the app must not lose a delete the person already saw happen.
export function commitAllNow() {
  pending.map((p) => p.id).forEach(finish)
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && commitAllNow())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useRemovals = () => useSyncExternalStore(subscribe, () => snapshot)
