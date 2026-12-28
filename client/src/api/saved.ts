// What the server last said, kept on the phone so the app can show it at once
// while the server wakes up, or with no signal at all. Cleared on sign out.
import { useMemo, useSyncExternalStore } from 'react'

const PREFIX = 'homebase:'
let session = 0
/** Used only when the phone will not store anything. */
const unsaved = new Map<string, string>()
const listeners = new Set<() => void>()

function raw(key: string) {
  const kept = unsaved.get(key)
  if (kept !== undefined) return kept
  try {
    return localStorage.getItem(PREFIX + key)
  } catch {
    return null
  }
}

function parse<T>(value: string | null): T | undefined {
  try {
    return value ? (JSON.parse(value) as T) : undefined
  } catch {
    return undefined
  }
}

export const readSaved = <T>(key: string) => parse<T>(raw(key))

function write(key: string, value: unknown) {
  const text = JSON.stringify(value)
  try {
    localStorage.setItem(PREFIX + key, text)
    unsaved.delete(key)
  } catch {
    // Storage is full or blocked: the app still works, it just forgets this when closed.
    unsaved.set(key, text)
  }
  listeners.forEach((listener) => listener())
}

/**
 * Call before sending a request. The function it returns saves the answer,
 * unless someone has signed out in the meantime.
 */
export function saver(key: string) {
  const asked = session
  return (value: unknown) => {
    if (asked === session) write(key, value)
  }
}

export function clearSaved() {
  session++
  unsaved.clear()
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX))
      .forEach((key) => localStorage.removeItem(key))
  } catch {
    // Nothing could have been saved.
  }
  listeners.forEach((listener) => listener())
}

/** False while something is only in memory, because the phone would not store it. */
export const savedIsKept = () => unsaved.size === 0

export const watchSaved = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The saved copy, drawn again whenever it changes. */
export function useSaved<T>(key: string) {
  const value = useSyncExternalStore(watchSaved, () => raw(key))
  return useMemo(() => parse<T>(value), [value])
}
