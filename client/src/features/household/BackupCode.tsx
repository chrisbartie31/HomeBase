import { useState, type FormEvent } from 'react'
import { useHold } from '../../api/busy'
import { api, message } from '../../api/client'

export type BackupStatus = { createdAt: string; usedAt: string | null } | null

const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })

/** The owner's own way back in. The code is only ever held here, until this screen is left. */
export function BackupCode({ status, onMade }: { status: BackupStatus; onMade: () => void }) {
  const [asking, setAsking] = useState(false)
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // The code is shown only once.
  useHold(asking || code !== '')

  const ready = status && !status.usedAt

  async function make(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      const made = await api<{ code: string }>('/api/household/backup-code', 'POST', fields)
      setCode(made.code)
      setCopied(false)
      setAsking(false)
      onMade()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    setError('')
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
    } catch {
      setError('Could not copy it. Write the code down instead.')
    }
  }

  return (
    <section>
      <h2>Your backup code</h2>
      {code ? (
        <>
          <p className="card code long">{code}</p>
          <p>
            <strong>Save this outside HomeBase now, such as on paper or in a password app.</strong> It will not be shown
            again. Anyone who has it and knows your email can get into your account.
          </p>
          <button className="button" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button className="button ghost" onClick={() => setCode('')}>
            I have saved it
          </button>
        </>
      ) : (
        <>
          {ready ? (
            <p className="muted">
              Made on {day(status.createdAt)}. It is the only way to reset your own password if you forget it.
            </p>
          ) : (
            <div className="banner">
              <p>
                <strong>
                  {status ? 'You have used your backup code. Make a new one now.' : 'You have no backup code. Make one now.'}
                </strong>
                <br />
                Without one, a forgotten password cannot be reset, even while you are signed in.
              </p>
            </div>
          )}
          {asking ? (
            <form onSubmit={make}>
              <label>
                Your current password
                <input name="password" type="password" autoComplete="current-password" required />
              </label>
              {ready && <p className="muted">Your old backup code will stop working.</p>}
              <button className="button" disabled={busy}>
                Show my backup code
              </button>
              <button
                type="button"
                className="link"
                onClick={() => {
                  setAsking(false)
                  setError('')
                }}
              >
                Cancel
              </button>
            </form>
          ) : (
            <button className={ready ? 'button ghost' : 'button'} onClick={() => setAsking(true)}>
              {ready ? 'Replace backup code' : 'Make a backup code'}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
