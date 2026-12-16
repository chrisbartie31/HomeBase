import { useEffect, useState } from 'react'

type Status = 'checking' | 'online' | 'offline'

const messages: Record<Status, string> = {
  checking: 'Checking the server…',
  online: 'Connected to the server',
  offline: 'Cannot reach the server',
}

export default function App() {
  const [status, setStatus] = useState<Status>('checking')

  useEffect(() => {
    fetch('/api/health')
      .then((response) => setStatus(response.ok ? 'online' : 'offline'))
      .catch(() => setStatus('offline'))
  }, [])

  return (
    <main>
      <h1>HomeBase</h1>
      <p>Your family's lists and reminders.</p>
      <p role="status" className={`status ${status}`}>
        {messages[status]}
      </p>
    </main>
  )
}
