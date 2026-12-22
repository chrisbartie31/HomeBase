import { useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'

type Mode = 'signIn' | 'create' | 'reset'

const PATHS = { signIn: '/api/auth/login', create: '/api/auth/register', reset: '/api/auth/reset' }
const ACTIONS = { signIn: 'Sign in', create: 'Create account', reset: 'Save new password' }

export function AuthScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<Mode>('signIn')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      await api(PATHS[mode], 'POST', fields)
      onSignedIn()
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }

  function show(next: Mode) {
    setMode(next)
    setError('')
  }

  return (
    <main>
      <h1>HomeBase</h1>
      <p className="muted">Your family's lists and reminders.</p>
      {mode === 'reset' && (
        <p>
          Ask the owner of your household to open Family in HomeBase and tap “Reset password” next to your name. Then
          enter the code they get.
        </p>
      )}
      <form onSubmit={submit}>
        {mode === 'create' && (
          <label>
            Your name
            <input name="displayName" autoComplete="given-name" maxLength={40} required />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        {mode === 'reset' && (
          <label>
            Code
            <input name="code" className="code" autoComplete="one-time-code" autoCapitalize="characters" autoCorrect="off" required />
          </label>
        )}
        <label>
          {mode === 'reset' ? 'New password' : 'Password'}
          <input
            key={mode}
            name="password"
            type="password"
            autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
            minLength={mode === 'signIn' ? undefined : 8}
            required
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="button" disabled={busy}>
          {ACTIONS[mode]}
        </button>
      </form>
      <button className="button ghost" onClick={() => show(mode === 'signIn' ? 'create' : 'signIn')}>
        {mode === 'signIn' ? 'Create an account' : mode === 'create' ? 'I already have an account' : 'Back to sign in'}
      </button>
      {mode === 'signIn' && (
        <button className="link" onClick={() => show('reset')}>
          Forgot password?
        </button>
      )}
    </main>
  )
}
