import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, message } from './api/client'
import { TabBar, type Tab } from './components/TabBar'
import { AuthScreen } from './features/auth/AuthScreen'
import { FamilyScreen } from './features/household/FamilyScreen'
import { JoinScreen } from './features/household/JoinScreen'
import { InstallScreen } from './features/install/InstallScreen'
import { needsInstall } from './features/install/needsInstall'
import { ShoppingScreen } from './features/shopping/ShoppingScreen'

type Me = { displayName: string; household: { name: string } | null }
type State = { kind: 'loading' } | { kind: 'signedOut' } | { kind: 'signedIn'; me: Me } | { kind: 'failed'; error: string }

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [tab, setTab] = useState<Tab>('shopping')
  const [showInstall, setShowInstall] = useState(needsInstall)

  const refresh = useCallback(() => {
    api<Me>('/api/me').then(
      (me) => setState({ kind: 'signedIn', me }),
      (e) =>
        setState(
          e instanceof ApiError && e.status === 401
            ? { kind: 'signedOut' }
            : { kind: 'failed', error: message(e) },
        ),
    )
  }, [])

  useEffect(refresh, [refresh])

  async function signOut() {
    await api('/api/auth/logout', 'POST').catch(() => {})
    setTab('shopping')
    refresh()
  }

  if (showInstall) return <InstallScreen onSkip={() => setShowInstall(false)} />
  if (state.kind === 'loading') return <main aria-busy="true">Loading…</main>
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
      {tab === 'shopping' ? <ShoppingScreen /> : <FamilyScreen onSignOut={signOut} />}
      <TabBar current={tab} onChange={setTab} />
    </>
  )
}
