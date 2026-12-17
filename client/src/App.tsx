import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, message } from './api/client'
import { TabBar, type Tab } from './components/TabBar'
import { UndoToast } from './components/UndoToast'
import { AuthScreen } from './features/auth/AuthScreen'
import { FamilyScreen } from './features/household/FamilyScreen'
import { JoinScreen } from './features/household/JoinScreen'
import { InstallScreen } from './features/install/InstallScreen'
import { needsInstall } from './features/install/needsInstall'
import { turnOff } from './features/notifications/push'
import { RemindersScreen } from './features/reminders/RemindersScreen'
import { ShoppingScreen } from './features/shopping/ShoppingScreen'

const WAKE_LIMIT_MS = 90_000

function Splash() {
  return (
    <main className="splash" aria-busy="true">
      <img src="/icon-192.png" alt="" width="96" height="96" />
      <h1>HomeBase</h1>
      <p role="status">Getting things ready…</p>
    </main>
  )
}

type Me ={ id: string; displayName: string; household: { name: string } | null }
type State = { kind: 'loading' } | { kind: 'signedOut' } | { kind: 'signedIn'; me: Me } | { kind: 'failed'; error: string }

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  // A tapped notification says which screen to open.
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(location.search).get('tab') === 'reminders' ? 'reminders' : 'shopping',
  )
  const [showInstall, setShowInstall] = useState(needsInstall)

  const refresh = useCallback(() => {
    let cancelled = false
    const started = Date.now()

    const load = () =>
      api<Me>('/api/me').then(
        (me) => !cancelled && setState({ kind: 'signedIn', me }),
        (e) => {
          if (cancelled) return
          if (e instanceof ApiError && e.status === 401) return setState({ kind: 'signedOut' })
          // The free server sleeps when idle. Keep trying for a minute while it wakes.
          const waking = e instanceof ApiError && (e.status === 0 || e.status >= 500)
          if (waking && Date.now() - started < WAKE_LIMIT_MS) return void setTimeout(load, 3000)
          setState({ kind: 'failed', error: message(e) })
        },
      )

    load()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(refresh, [refresh])

  useEffect(() => {
    const open = (event: MessageEvent) => {
      if (event.data?.tab === 'shopping' || event.data?.tab === 'reminders') setTab(event.data.tab)
    }
    navigator.serviceWorker?.addEventListener('message', open)
    return () => navigator.serviceWorker?.removeEventListener('message', open)
  }, [])

  async function signOut() {
    await turnOff().catch(() => {})
    await api('/api/auth/logout', 'POST').catch(() => {})
    setTab('shopping')
    refresh()
  }

  if (showInstall) return <InstallScreen onSkip={() => setShowInstall(false)} />
  if (state.kind === 'loading') return <Splash />
  if (state.kind === 'failed')
    return (
      <main>
        <p role="alert">{state.error}</p>
        <button className="button" onClick={refresh}>
          Try again
        </button>
      </main>
    )
  if (state.kind === 'signedOut') return <AuthScreen onSignedIn={refresh} />
  if (!state.me.household) return <JoinScreen onJoined={refresh} onSignOut={signOut} />

  return (
    <>
      {tab === 'shopping' && <ShoppingScreen />}
      {tab === 'reminders' && <RemindersScreen myId={state.me.id} />}
      {tab === 'family' && <FamilyScreen onSignOut={signOut} />}
      <UndoToast />
      <TabBar current={tab} onChange={setTab} />
    </>
  )
}
