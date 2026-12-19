import { useSyncExternalStore } from 'react'

// Removing something hides it at once and shows an Undo toast. The real delete
// only goes to the server when the toast runs out, so Undo is always safe.
// This lives outside React so a pending delete survives switching tabs.

export type Removal = { id: number; itemId: string; label: string; commit: () => Promise<unknown> }

export const UNDO_MS = 5000

let pending: Removal[] = []
let committing = new Set<string>()
let snapshot = { toast: undefined as Removal | undefined, hidden: new Set<string>() }
let nextId = 0
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const listeners = new Set<() => void>()

function emit() {
  snapshot = {
    toast: pending[pending.length - 1],
    hidden: new Set([...pending.map((p) => p.itemId), ...committing]),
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
  committing.add(removal.itemId)
  emit()
  void removal
    .commit()
    .catch(() => {})
    .finally(() => {
      committing.delete(removal.itemId)
      emit()
    })
}

export function removeWithUndo(itemId: string, label: string, commit: () => Promise<unknown>) {
  const id = nextId++
  pending = [...pending, { id, itemId, label, commit }]
  timers.set(id, setTimeout(() => finish(id), UNDO_MS))
  emit()
}

export const isRemoving = (itemId: string) => pending.some((p) => p.itemId === itemId)

export function undoRemoval(id: number) {
  clearTimeout(timers.get(id))
  timers.delete(id)
  pending = pending.filter((p) => p.id !== id)
  emit()
}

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
