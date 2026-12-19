import { useCallback, useEffect, useState } from 'react'
import { api, message } from '../../api/client'
import { useLive } from '../../api/live'
import { readSaved, saver } from '../../api/saved'
import { SkeletonList } from '../../components/Skeleton'
import { removeWithUndo, useRemovals } from '../../components/undo'
import { NotificationBanner } from '../notifications/NotificationBanner'
import { NewReminder, type Member } from './NewReminder'
import { whenLabel } from './when'

type Reminder = { id: string; title: string; dueAt: string; repeat: string; assigneeIds: string[] }

export function RemindersScreen({ myId }: { myId: string }) {
  const [reminders, setReminders] = useState(() => readSaved<Reminder[]>('reminders'))
  const [members, setMembers] = useState(() => readSaved<{ members: Member[] }>('household')?.members ?? [])
  const [everyone, setEveryone] = useState(false)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const { hidden } = useRemovals()

  const load = useCallback(() => {
    const keepReminders = saver('reminders')
    const keepHousehold = saver('household')
    Promise.all([api<Reminder[]>('/api/reminders'), api<{ members: Member[] }>('/api/household')]).then(
      ([list, household]) => {
        keepReminders(list)
        keepHousehold(household)
        setReminders(list)
        setMembers(household.members)
        setError('')
      },
      (e) => setError(message(e)),
    )
  }, [])

  useEffect(load, [load])
  useLive('remindersChanged', load)

  async function change(id: string, method: string, body?: unknown) {
    try {
      await api(`/api/reminders/${id}`, method, body)
    } catch (e) {
      setError(message(e))
    }
    load()
  }

  if (adding)
    return (
      <NewReminder
        members={members}
        myId={myId}
        onClose={() => {
          setAdding(false)
          load()
        }}
      />
    )

  const shown = reminders?.filter((r) => !hidden.has(r.id)).filter((r) => everyone || r.assigneeIds.length === 0 || r.assigneeIds.includes(myId))

  const forWhom = (reminder: Reminder) =>
    reminder.assigneeIds.length === 0
      ? 'everyone'
      : members
          .filter((m) => reminder.assigneeIds.includes(m.userId))
          .map((m) => (m.userId === myId ? 'you' : m.name))
          .join(', ')

  return (
    <main>
      <h1>Reminders</h1>
      <NotificationBanner />
      <div className="segments">
        <button aria-pressed={!everyone} onClick={() => setEveryone(false)}>
          Mine
        </button>
        <button aria-pressed={everyone} onClick={() => setEveryone(true)}>
          Everyone
        </button>
      </div>
      <button className="button" onClick={() => setAdding(true)}>
        New reminder
      </button>
      {error && <p role="alert">{error}</p>}
      {!reminders && <SkeletonList />}
      {shown?.length === 0 && <p className="muted">Nothing to remember right now.</p>}
      {shown && shown.length > 0 && (
        <ul className="card">
          {shown.map((reminder) => {
            const due = new Date(reminder.dueAt)
            const repeats = reminder.repeat !== 'Never'
            return (
              <li key={reminder.id} className="row">
                {!repeats && (
                  <button
                    className="circle"
                    aria-label={`Done: ${reminder.title}`}
                    onClick={() => {
                      // Disappears straight away; the reload puts it back if saving failed.
                      setReminders((current) => current?.filter((r) => r.id !== reminder.id))
                      void change(reminder.id, 'PATCH', { done: true })
                    }}
                  />
                )}
                <span className="grow text">
                  {reminder.title}
                  <small>
                    {whenLabel(due)}
                    {repeats && `, ${reminder.repeat.toLowerCase()}`}, for {forWhom(reminder)}
                  </small>
                </span>
                {due < new Date() && <span className="pill bad">Overdue</span>}
                <button
                  className="remove"
                  aria-label={`Remove ${reminder.title}`}
                  onClick={() => removeWithUndo(reminder.id, reminder.title, () => change(reminder.id, 'DELETE'))}
                >
                  ×
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </main>
  )
}
