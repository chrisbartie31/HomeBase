import { useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'

type Props = { invite: string; onJoined: () => void; onSignOut: () => void }

export function JoinScreen({ invite, onJoined, onSignOut }: Props) {
  const [error, setError] = useState('')

  async function send(event: FormEvent<HTMLFormElement>, path: string) {
    event.preventDefault()
    setError('')
    try {
      await api(path, 'POST', Object.fromEntries(new FormData(event.currentTarget)))
      onJoined()
    } catch (e) {
      setError(message(e))
    }
  }

  return (
    <main>
      <h1>Your household</h1>
      <p className="muted">
        {invite
          ? 'Your family code is filled in. Tap “Join household” to join.'
          : 'Join your family with the code from your invite message, or start a new home.'}
      </p>
      {error && <p role="alert">{error}</p>}
      <form onSubmit={(e) => send(e, '/api/household/join')}>
        <label>
          Invite code
          <input
            key={invite}
            name="code"
            className="code"
            defaultValue={invite}
            autoCapitalize="characters"
            autoCorrect="off"
            maxLength={8}
            required
          />
        </label>
        <button className="button">Join household</button>
      </form>
      <form onSubmit={(e) => send(e, '/api/household')}>
        <label>
          Household name
          <input name="name" maxLength={60} required />
        </label>
        <button className="button ghost">Create household</button>
      </form>
      <button className="link" onClick={onSignOut}>
        Sign out
      </button>
    </main>
  )
}
