import { useCallback, useEffect, useState } from 'react'
import { api, message } from '../../api/client'
import { useLive } from '../../api/live'
import { readSaved, saver } from '../../api/saved'
import { NotificationBanner } from '../notifications/NotificationBanner'

type Household = {
  name: string
  inviteCode: string
  isOwner: boolean
  members: { userId: string; name: string; isOwner: boolean }[]
}

export function FamilyScreen({ onSignOut }: { onSignOut: () => void }) {
  const [household, setHousehold] = useState(() => readSaved<Household>('household'))
  const [error, setError] = useState('')

  const load = useCallback(() => {
    const keep = saver('household')
    api<Household>('/api/household').then(
      (result) => {
        keep(result)
        setHousehold(result)
        setError('')
      },
      (e) => setError(message(e)),
    )
  }, [])

  useEffect(load, [load])
  useLive('householdChanged', load)

  async function newCode() {
    try {
      await api('/api/household/code', 'POST')
      load()
    } catch (e) {
      setError(message(e))
    }
  }

  return (
    <main>
      <h1>Family</h1>
      <NotificationBanner />
      {error && <p role="alert">{error}</p>}
      {household && (
        <>
          <p className="muted">{household.name}</p>
          <ul className="card">
            {household.members.map((member) => (
              <li key={member.userId} className="row">
                <span className="grow">{member.name}</span>
                {member.isOwner && <span className="pill">Owner</span>}
              </li>
            ))}
          </ul>
          <h2>Invite code</h2>
          <p className="card code">{household.inviteCode}</p>
          {household.isOwner && (
            <button className="button ghost" onClick={newCode}>
              Make a new code
            </button>
          )}
        </>
      )}
      <button className="button ghost" onClick={onSignOut}>
        Sign out
      </button>
    </main>
  )
}
