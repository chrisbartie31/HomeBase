import { useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'

export type Member = { userId: string; name: string }

const repeats = ['Never', 'Daily', 'Weekly', 'Monthly']
const two = (n: number) => String(n).padStart(2, '0')

export function NewReminder({ members, myId, onClose }: { members: Member[]; myId: string; onClose: () => void }) {
  // Starts at the next full hour, on this phone's clock.
  const [start] = useState(() => new Date(Math.ceil((Date.now() + 60_000) / 3_600_000) * 3_600_000))
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(`${start.getFullYear()}-${two(start.getMonth() + 1)}-${two(start.getDate())}`)
  const [time, setTime] = useState(`${two(start.getHours())}:${two(start.getMinutes())}`)
  const [repeat, setRepeat] = useState('Never')
  const [who, setWho] = useState<'everyone' | 'me' | 'choose'>('everyone')
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (who === 'choose' && chosen.length === 0) return setError('Tick at least one person.')
    setBusy(true)
    setError('')
    try {
      await api('/api/reminders', 'POST', {
        title,
        dueAt: new Date(`${date}T${time}`).toISOString(),
        repeat,
        assigneeIds: who === 'everyone' ? [] : who === 'me' ? [myId] : chosen,
      })
      onClose()
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }

  return (
    <main>
      <h1>New reminder</h1>
      <form onSubmit={save}>
        <label>
          What to remember
          <input value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)} />
        </label>

        <h2>For</h2>
        <div className="segments">
          {(['everyone', 'me', 'choose'] as const).map((option) => (
            <button type="button" key={option} aria-pressed={who === option} onClick={() => setWho(option)}>
              {option === 'everyone' ? 'Everyone' : option === 'me' ? 'Me' : 'Choose'}
            </button>
          ))}
        </div>
        {who === 'choose' &&
          members.map((member) => (
            <label key={member.userId} className="choice">
              <input
                type="checkbox"
                checked={chosen.includes(member.userId)}
                onChange={(e) =>
                  setChosen(e.target.checked ? [...chosen, member.userId] : chosen.filter((id) => id !== member.userId))
                }
              />
              {member.name}
            </label>
          ))}

        <label>
          Date
          <input type="date" value={date} required onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Time
          <input type="time" value={time} required onChange={(e) => setTime(e.target.value)} />
        </label>

        <h2>Repeat</h2>
        <div className="segments">
          {repeats.map((option) => (
            <button type="button" key={option} aria-pressed={repeat === option} onClick={() => setRepeat(option)}>
              {option}
            </button>
          ))}
        </div>

        {error && <p role="alert">{error}</p>}
        <button className="button" disabled={busy}>
          Save reminder
        </button>
        <button type="button" className="button ghost" onClick={onClose}>
          Cancel
        </button>
      </form>
    </main>
  )
}
