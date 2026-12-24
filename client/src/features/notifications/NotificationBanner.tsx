import { useEffect, useState } from 'react'
import { message, unreachable } from '../../api/client'
import { pushState, turnOn, type PushState } from './push'

export function NotificationBanner() {
  const [state, setState] = useState<PushState>()
  const [error, setError] = useState('')

  useEffect(() => {
    // Without a connection there is nothing to do about it. It checks again next time.
    pushState().then(setState, (e) => setError(unreachable(e) ? '' : message(e)))
  }, [])

  async function enable() {
    setError('')
    try {
      setState(await turnOn())
    } catch (e) {
      setError(message(e))
    }
  }

  if (error && state !== 'off') return <p role="alert">{error}</p>
  if (state === undefined || state === 'on') return null

  return (
    <div className="banner">
      {state === 'off' && (
        <>
          <p>
            <strong>Turn on notifications</strong>
            <br />
            So reminders and list changes reach this phone.
          </p>
          <button className="button" onClick={enable}>
            Turn on
          </button>
        </>
      )}
      {state === 'blocked' && <p>Notifications are blocked. Allow them for HomeBase in your phone's Settings.</p>}
      {state === 'unsupported' && (
        <p>This browser cannot show notifications. On an iPhone, open HomeBase from its home screen icon.</p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
