import { useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'

export function AuthScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      await api(creating ? '/api/auth/register' : '/api/auth/login', 'POST', fields)
      onSignedIn()
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }

  return (
    <main>
      <h1>HomeBase</h1>
      <p className="muted">Your family's lists and reminders.</p>
      <form onSubmit={submit}>
        {creating && (
          <label>
            Your name
            <input name="displayName" autoComplete="given-name" maxLength={40} required />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={creating ? 'new-password' : 'current-password'}
            minLength={creating ? 8 : undefined}
            required
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="button" disabled={busy}>
          {creating ? 'Create account' : 'Sign in'}
        </button>
      </form>
      <button
        className="button ghost"
        onClick={() => {
          setCreating(!creating)
          setError('')
        }}
      >
        {creating ? 'I already have an account' : 'Create an account'}
      </button>
    </main>
  )
}
