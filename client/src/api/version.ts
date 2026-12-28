// Finds out whether a newer HomeBase than the one running is saved on this phone.
import { useEffect, useState } from 'react'

const MINUTE = 60_000
/** Time between checks once one has worked, however often someone comes back to the app. */
const AGAIN_MS = 10 * MINUTE
/** Longer than sw.js waits for everything, so this only matters if the phone stopped it. */
const ANSWER_MS = 4 * MINUTE

// Built files have a new name whenever they change, so their names say which version this is.
const running = () =>
  [...document.querySelectorAll('script[src^="/assets/"], link[href^="/assets/"]')].map(
    (el) => el.getAttribute('src') ?? el.getAttribute('href')!,
  )

const sameFiles = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join()

/**
 * Asks sw.js to fetch the newest version. It only names the files once the server has answered
 * and every one of them is on the phone. Resolves to undefined when that did not work out.
 */
function newerIsSaved() {
  return new Promise<boolean | undefined>((resolve) => {
    const worker = navigator.serviceWorker?.controller
    const mine = running()
    if (!worker || mine.length === 0) return resolve(undefined)
    const { port1, port2 } = new MessageChannel()
    const finish = (answer?: boolean) => {
      clearTimeout(timer)
      navigator.serviceWorker.removeEventListener('controllerchange', replaced)
      port1.close()
      resolve(answer)
    }
    // Another sw.js has taken over, so the one that was asked may never answer.
    const replaced = () => finish()
    navigator.serviceWorker.addEventListener('controllerchange', replaced)
    const timer = setTimeout(finish, ANSWER_MS)
    port1.onmessage = ({ data }: MessageEvent<{ files?: string[] }>) =>
      finish(data.files && !sameFiles(data.files, mine))
    worker.postMessage({ check: true }, [port2])
  })
}

/** `ready` is true when reloading would open a newer version, even with no connection. */
export function useNewVersion() {
  const [ready, setReady] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let stopped = false
    let asking = false
    let next = 0
    const check = async () => {
      if (document.visibilityState !== 'visible' || asking || Date.now() < next) return
      asking = true
      const newer = await newerIsSaved()
      asking = false
      // After a failure, try again within a minute.
      next = Date.now() + (newer === undefined ? MINUTE / 2 : AGAIN_MS)
      if (newer !== undefined && !stopped) setReady(newer)
    }
    const back = () => {
      if (document.visibilityState !== 'visible') return
      // Dismissing it lasts until someone next comes back to the app.
      setDismissed(false)
      void check()
    }
    // The first sw.js, or a new one, is ready to be asked.
    const replaced = () =>
      // After the question to the last one has been given up.
      setTimeout(() => {
        next = 0
        void check()
      })
    void check()
    navigator.serviceWorker?.addEventListener('controllerchange', replaced)
    const timer = setInterval(check, MINUTE)
    document.addEventListener('visibilitychange', back)
    return () => {
      stopped = true
      clearInterval(timer)
      navigator.serviceWorker?.removeEventListener('controllerchange', replaced)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])

  return { ready: ready && !dismissed, dismiss: () => setDismissed(true) }
}
