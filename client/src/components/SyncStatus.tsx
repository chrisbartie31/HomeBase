import { useEffect, useState, useSyncExternalStore } from 'react'
import { isOffline, watchOffline } from '../api/client'
import { useUnsentCount, type Owner } from '../api/outbox'

// A quick send says nothing. Only one that kept someone waiting says when it is done.
const QUICK_MS = 1000
const SENT_MS = 4000

type Props = {
  owner: Owner
  /** Set while the phone's saved copy is showing and the server has not confirmed it. */
  stale?: 'updating' | 'offline'
  onRetry: () => void
}

/** The small label at the top that says whether everything has been sent. */
export function SyncStatus({ owner, stale, onRetry }: Props) {
  const unsent = useUnsentCount(owner)
  const offline = useSyncExternalStore(watchOffline, isOffline)
  const waiting = unsent > 0
  // Turns true a moment after waiting starts, and false a moment after it ends.
  const [waited, setWaited] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setWaited(waiting), waiting ? QUICK_MS : SENT_MS)
    return () => clearTimeout(timer)
  }, [waiting])

  const changes = `${unsent} ${unsent === 1 ? 'change' : 'changes'} waiting to send`

  if (waiting && waited)
    return (
      <p className="sync now" role="status">
        {offline ? `Offline. ${changes}` : changes}
      </p>
    )
  if (waited && !waiting && !offline)
    return (
      <p className="sync now" role="status">
        All changes sent
      </p>
    )
  if (offline)
    return (
      <p className="sync" role="status">
        Offline. Showing your saved lists
      </p>
    )
  if (stale)
    return (
      <p className="sync" role="status">
        {stale === 'updating' ? (
          'Updating…'
        ) : (
          <>
            Not up to date.{' '}
            <button className="link" onClick={onRetry}>
              Try again
            </button>
          </>
        )}
      </p>
    )
  return null
}
