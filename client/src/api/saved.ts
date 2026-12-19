// What the server last said, kept on the phone so the app can show it at once
// while the server wakes up. Cleared on sign out.
const PREFIX = 'homebase:'
let session = 0

export function readSaved<T>(key: string): T | undefined {
  try {
    const value = localStorage.getItem(PREFIX + key)
    return value ? (JSON.parse(value) as T) : undefined
  } catch {
    return undefined
  }
}

/**
 * Call before sending a request. The function it returns saves the answer,
 * unless someone has signed out in the meantime.
 */
export function saver(key: string) {
  const asked = session
  return (value: unknown) => {
    if (asked !== session) return
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value))
    } catch {
      // Storage is full or blocked: the app still works, it just starts slower.
    }
  }
}

export function clearSaved() {
  session++
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(PREFIX))
      .forEach((key) => localStorage.removeItem(key))
  } catch {
    // Nothing could have been saved.
  }
}
