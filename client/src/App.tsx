import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, message } from './api/client'
import { useKeepLists } from './api/lists'
import { clearWaiting, countUnsent, useSendWaiting } from './api/outbox'
import { clearPhotos } from './api/photos'
import { clearSaved, readSaved, saver } from './api/saved'
import { MotionScreen } from './components/MotionScreen'
import { SyncStatus } from './components/SyncStatus'
import { TabBar, type Tab } from './components/TabBar'
import { UndoToast } from './components/UndoToast'
import { UpdateMessage } from './components/UpdateMessage'
import { useKeyboardInset } from './components/viewport'
import { AuthScreen } from './features/auth/AuthScreen'
import { FamilyScreen } from './features/household/FamilyScreen'
import { JoinScreen } from './features/household/JoinScreen'
import { forgetInvite, takeInvite } from './features/household/invite'
import { InstallScreen } from './features/install/InstallScreen'
import { needsInstall } from './features/install/needsInstall'
import { turnOff } from './features/notifications/push'
import { RemindersScreen } from './features/reminders/RemindersScreen'
import { ShoppingScreen } from './features/shopping/ShoppingScreen'
import { ThailandScreen } from './features/thailand/ThailandScreen'

const WAKE_LIMIT_MS = 90_000
const RETRY_MS = 15_000

function Splash() {
  return (
    <main className="splash" aria-busy="true">
      <img src="/icon-192.png" alt="" width="96" height="96" />
      <h1>HomeBase</h1>
      <p role="status">Getting things ready…</p>
    </main>
  )
}

type Me = { id: string; displayName: string; household: { id: string; name: string } | null }
type State =
  | { kind: 'loading' }
  | { kind: 'signedOut' }
  // `stale` means the phone's saved copy is showing and the server has not confirmed it.
  | { kind: 'signedIn'; me: Me; stale?: 'updating' | 'offline' }
  | { kind: 'failed'; error: string }

function forgetLists() {
  clearSaved()
  clearPhotos()
}

// Whoever was signed in last time sees their lists at once, without waiting for the server.
function firstState(): State {
  const me = readSaved<Me>('me')
  return me ? { kind: 'signedIn', me, stale: 'updating' } : { kind: 'loading' }
}

// Which tab to come back to after an update. Only for this one reload.
const TAB = 'homebase-tab'
const TABS: Tab[] = ['shopping', 'thailand', 'reminders', 'family']

function firstTab(): Tab {
  try {
    const last = sessionStorage.getItem(TAB)
    const tab = TABS.find((t) => t === last)
    if (tab) return tab
  } catch {
    // Then it opens on the usual one.
  }
  // A tapped notification says which screen to open.
  return new URLSearchParams(location.search).get('tab') === 'reminders' ? 'reminders' : 'shopping'
}

function forgetTab() {
  try {
    sessionStorage.removeItem(TAB)
  } catch {
    // Nothing could have been saved.
  }
}

function update(tab: Tab) {
  try {
    sessionStorage.setItem(TAB, tab)
  } catch {
    // The update matters more than the tab.
  }
  location.reload()
}

export default function App() {
  const [state, setState] = useState<State>(firstState)
  const [tab, setTab] = useState<Tab>(firstTab)
  useEffect(forgetTab, [])
  const [showInstall, setShowInstall] = useState(needsInstall)
  const [invite, setInvite] = useState(takeInvite)

  useKeyboardInset()

  // Only the newest check may change the screen.
  const latest = useRef(0)

  const refresh = useCallback(() => {
    const attempt = ++latest.current
    const started = Date.now()

    const load = () => {
      const keep = saver('me')
      api<Me>('/api/me').then(
        (me) => {
          if (attempt !== latest.current) return
          keep(me)
          setState({ kind: 'signedIn', me })
        },
        (e) => {
          if (attempt !== latest.current) return
          if (e instanceof ApiError && e.status === 401) {
            forgetLists()
            return setState({ kind: 'signedOut' })
          }
          // The free server sleeps when idle. Keep trying for a minute while it wakes.
          const waking = e instanceof ApiError && (e.status === 0 || e.status >= 500)
          if (waking && Date.now() - started < WAKE_LIMIT_MS) return void setTimeout(load, 3000)
          setState((current) =>
            current.kind === 'signedIn' ? { ...current, stale: 'offline' } : { kind: 'failed', error: message(e) },
          )
          // The saved lists are showing, so carry on asking quietly.
          if (readSaved('me')) setTimeout(load, RETRY_MS)
        },
      )
    }

    load()
    return () => {
      latest.current++
    }
  }, [])

  useEffect(refresh, [refresh])

  const me = state.kind === 'signedIn' ? state.me : undefined
  useSendWaiting(me?.id, me?.household?.id, refresh)

  // An invite link opened in a tab that already has HomeBase does not reload the page.
  useEffect(() => {
    const open = () => setInvite(takeInvite())
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])

  // Once the server says they are in a household, an invite has nothing left to do.
  const settled = state.kind === 'signedIn' && !state.stale && state.me.household !== null
  useKeepLists(settled)
  useEffect(() => {
    if (!settled || !invite) return
    forgetInvite()
    setInvite('')
  }, [settled, invite])

  const offline = state.kind === 'signedIn' && state.stale === 'offline'
  useEffect(() => {
    if (!offline) return
    const again = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', again)
    window.addEventListener('online', again)
    return () => {
      document.removeEventListener('visibilitychange', again)
      window.removeEventListener('online', again)
    }
  }, [offline, refresh])

  useEffect(() => {
    const open = (event: MessageEvent) => {
      if (event.data?.tab === 'shopping' || event.data?.tab === 'reminders') setTab(event.data.tab)
    }
    navigator.serviceWorker?.addEventListener('message', open)
    return () => navigator.serviceWorker?.removeEventListener('message', open)
  }, [])

  async function signOut() {
    const unsent = me?.household ? countUnsent({ userId: me.id, householdId: me.household.id }) : 0
    if (unsent > 0 && !confirm('Some changes have not been sent yet. If you sign out now, they will be lost.')) return
    await turnOff().catch(() => {})
    await api('/api/auth/logout', 'POST').catch(() => {})
    forgetLists()
    if (me) clearWaiting(me.id)
    setState({ kind: 'loading' })
    setTab('shopping')
    refresh()
  }

  // Everything before the lists: these screens have no tab bar.
  function first(): { name: string; view: ReactNode } | undefined {
    if (showInstall) return { name: 'install', view: <InstallScreen invite={invite} onSkip={() => setShowInstall(false)} /> }
    if (state.kind === 'loading') return { name: 'splash', view: <Splash /> }
    if (state.kind === 'failed')
      return {
        name: 'failed',
        view: (
          <main>
            <p role="alert">{state.error}</p>
            <button className="button" onClick={refresh}>
              Try again
            </button>
          </main>
        ),
      }
    if (state.kind === 'signedOut')
      return {
        name: 'signedOut',
        view: (
          <AuthScreen
            invited={invite !== ''}
            onSignedIn={(usedBackupCode) => {
              // The Family screen asks for a new backup code.
              if (usedBackupCode) setTab('family')
              refresh()
            }}
          />
        ),
      }
    if (!state.me.household) return { name: 'join', view: <JoinScreen invite={invite} onJoined={refresh} onSignOut={signOut} /> }
  }

  const whole = first()
  const home = !whole && state.kind === 'signedIn' && state.me.household

  return (
    <>
      {home && <SyncStatus owner={{ userId: state.me.id, householdId: home.id }} stale={state.stale} onRetry={refresh} />}
      <MotionScreen screen={whole?.name ?? tab} whole={whole !== undefined}>
        {whole?.view}
        {home && tab === 'shopping' && <ShoppingScreen userId={state.me.id} householdId={home.id} />}
        {home && tab === 'thailand' && <ThailandScreen userId={state.me.id} householdId={home.id} />}
        {home && tab === 'reminders' && <RemindersScreen myId={state.me.id} />}
        {home && tab === 'family' && <FamilyScreen onSignOut={signOut} />}
      </MotionScreen>
      {home && (
        <>
          <UndoToast />
          <UpdateMessage onUpdate={() => update(tab)} />
          <TabBar current={tab} onChange={setTab} />
        </>
      )}
    </>
  )
}
