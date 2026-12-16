export function InstallScreen({ onSkip }: { onSkip: () => void }) {
  return (
    <main>
      <h1>Put HomeBase on your home screen</h1>
      <p className="muted">Do this first. You will sign in inside the app.</p>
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
