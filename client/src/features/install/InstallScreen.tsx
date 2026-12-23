import { useState } from 'react'

export function InstallScreen({ invite, onSkip }: { invite: string; onSkip: () => void }) {
  const [copied, setCopied] = useState('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite)
      setCopied('Copied')
    } catch {
      setCopied('Could not copy. Write it down')
    }
  }

  return (
    <main>
      <h1>Put HomeBase on your home screen</h1>
      <p className="muted">Do this first. You will sign in inside the app.</p>
      {invite && (
        <section>
          <h2>Your family code</h2>
          <p className="card code">{invite}</p>
          <p>
            <strong>Keep this code for after installing.</strong> The app on your home screen will ask for it once you
            have made an account. It is also in your invite message.
          </p>
          <button className="button" onClick={copy}>
            <span aria-live="polite">{copied || 'Copy code'}</span>
          </button>
        </section>
      )}
      <ol className="card steps">
        <li>Tap the Share button</li>
        <li>Choose "Add to Home Screen"</li>
        <li>Open HomeBase from its icon</li>
      </ol>
      <button className="button ghost" onClick={onSkip}>
        Carry on in Safari
      </button>
    </main>
  )
}
