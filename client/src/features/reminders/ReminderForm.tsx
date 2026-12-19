import { useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'

export type Member = { userId: string; name: string }

const repeats = ['Never', 'Daily', 'Weekly', 'Monthly']
const two = (n: number) => String(n).padStart(2, '0')

export type Reminder = { id: string; title: string; dueAt: string; repeat: string; assigneeIds: string[] }

type Props = { members: Member[]; myId: string; reminder?: Reminder; onClose: () => void }

/** Adds a reminder, or changes the one passed in. */
export function ReminderForm({ members, myId, reminder, onClose }: Props) {
  // A new one starts at the next full hour. Times are on this phone's clock.
  const [start] = useState(() =>
    reminder ? new Date(reminder.dueAt) : new Date(Math.ceil((Date.now() + 60_000) / 3_600_000) * 3_600_000),
  )
  const [title, setTitle] = useState(reminder?.title ?? '')
  const [date, setDate] = useState(`${start.getFullYear()}-${two(start.getMonth() + 1)}-${two(start.getDate())}`)
  const [time, setTime] = useState(`${two(start.getHours())}:${two(start.getMinutes())}`)
  const [repeat, setRepeat] = useState(reminder?.repeat ?? 'Never')
  const [who, setWho] = useState<'everyone' | 'me' | 'choose'>(() => {
    const ids = reminder?.assigneeIds ?? []
    if (ids.length === 0) return 'everyone'
    return ids.length === 1 && ids[0] === myId ? 'me' : 'choose'
  })
  const [chosen, setChosen] = useState<string[]>(reminder?.assigneeIds ?? [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (who === 'choose' && chosen.length === 0) return setError('Tick at least one person.')
    setBusy(true)
    setError('')
    try {
      await api(reminder ? `/api/reminders/${reminder.id}` : '/api/reminders', reminder ? 'PUT' : 'POST', {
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
      <h1>{reminder ? 'Edit reminder' : 'New reminder'}</h1>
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
          {reminder ? 'Save changes' : 'Save reminder'}
        </button>
        <button type="button" className="button ghost" onClick={onClose}>
          Cancel
        </button>
      </form>
    </main>
  )
}
