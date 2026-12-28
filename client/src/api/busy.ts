// Things a reload would lose or cut short: a form being filled in, a change on its way
// to the server. The app only offers to reload while there are none.
import { useEffect, useSyncExternalStore } from 'react'

let holds = 0
const listeners = new Set<() => void>()

function add(change: number) {
  holds += change
  listeners.forEach((listener) => listener())
}

/** Call when something starts. Call the function it returns when that has ended. */
export function hold() {
  let held = true
  add(1)
  return () => {
    if (held) add(-1)
    held = false
  }
}

export function useHold(active: boolean) {
  useEffect(() => (active ? hold() : undefined), [active])
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useBusy = () => useSyncExternalStore(subscribe, () => holds > 0)
