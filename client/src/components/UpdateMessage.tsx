import { useEffect, useState } from 'react'
import { useBusy } from '../api/busy'
import { useAllKept } from '../api/outbox'
import { useNewVersion } from '../api/version'
import { CloseIcon } from './Icons'
import { Pop } from './Pop'
import { useRemovals } from './undo'

/** So it does not blink between two things, or slide in under a finger. */
const CALM_MS = 1000

/**
 * Says that a newer version is on the phone. Nothing reloads until it is tapped, and it is only
 * there while a reload loses nothing. It shares its place with the Undo message, which goes first.
 */
export function UpdateMessage({ onUpdate }: { onUpdate: () => void }) {
  const { ready, dismiss } = useNewVersion()
  const { toast, failure, hidden } = useRemovals()
  const busy = useBusy()
  const kept = useAllKept()
  // `hidden` also has the removals whose Undo has run out but which the server has not confirmed.
  const wait = busy || !kept || Boolean(toast || failure) || hidden.size > 0
  const [calm, setCalm] = useState(false)

  useEffect(() => {
    if (wait) return
    const timer = setTimeout(() => setCalm(true), CALM_MS)
    return () => {
      clearTimeout(timer)
      setCalm(false)
    }
  }, [wait])

  return (
    // Always on the page, because screen readers only announce what changes inside it.
    <div role="status">
      <Pop>
        {ready && calm && !wait && (
          <div className="toast update">
            <button className="go" onClick={onUpdate}>
              New version ready. <strong>Tap to update</strong>
            </button>
            <button aria-label="Not now" onClick={dismiss}>
              <CloseIcon />
            </button>
          </div>
        )}
      </Pop>
    </div>
  )
}
