import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr'
import { useEffect, useRef } from 'react'

/**
 * Calls onChange when another phone in the household changes something.
 * iPhones drop the connection in the background, so it also calls it on reconnect
 * and whenever the app comes back into view.
 */
export function useLive(event: 'shoppingChanged' | 'thailandChanged' | 'householdChanged' | 'remindersChanged', onChange: () => void) {
  const latest = useRef(onChange)

  useEffect(() => {
    latest.current = onChange
  })

  useEffect(() => {
    const changed = () => latest.current()
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined

    const connection = new HubConnectionBuilder()
      .withUrl('/hubs/household')
      // Keep trying for as long as the app is open.
      .withAutomaticReconnect({ nextRetryDelayInMilliseconds: (c) => Math.min(c.previousRetryCount * 2000, 15000) })
      .configureLogging(LogLevel.Warning)
      .build()

    connection.on(event, changed)
    connection.onreconnected(changed)

    const start = () =>
      connection.start().then(changed, () => {
        if (!stopped) retry = setTimeout(start, 5000)
      })
    void start()

    const onVisible = () => {
      if (document.visibilityState === 'visible') changed()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      stopped = true
      clearTimeout(retry)
      document.removeEventListener('visibilitychange', onVisible)
      void connection.stop()
    }
  }, [event])
}
