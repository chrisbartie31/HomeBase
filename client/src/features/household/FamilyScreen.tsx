import { useCallback, useEffect, useState } from 'react'
import { useHold } from '../../api/busy'
import { api, message, unreachable } from '../../api/client'
import { useLive } from '../../api/live'
import { readSaved, saver } from '../../api/saved'
import { WhatsAppIcon } from '../../components/Icons'
import { BackupCode, type BackupStatus } from './BackupCode'
import { whatsAppInvite } from './invite'
import { NotificationBanner } from '../notifications/NotificationBanner'

type Household = {
  name: string
  inviteCode: string
  isOwner: boolean
  members: { userId: string; name: string; isOwner: boolean }[]
  backupCode?: BackupStatus
}

type ResetCode = { name: string; code: string; expiresAt: string }

export function FamilyScreen({ onSignOut }: { onSignOut: () => void }) {
  const [household, setHousehold] = useState(() => readSaved<Household>('household'))
  const [error, setError] = useState('')
  const [reset, setReset] = useState<ResetCode>()
  // The code is shown only once.
  useHold(reset !== undefined)

  const load = useCallback(() => {
    const keep = saver('household')
    api<Household>('/api/household').then(
      (result) => {
        keep(result)
        setHousehold(result)
        setError('')
      },
      // With a saved copy on screen there is nothing to worry anyone about.
      (e) => setError(unreachable(e) && readSaved('household') ? '' : message(e)),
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

  async function makeResetCode(userId: string, name: string) {
    setReset(undefined)
    setError('')
    try {
      const made = await api<Omit<ResetCode, 'name'>>(`/api/household/members/${userId}/reset-code`, 'POST')
      setReset({ name, ...made })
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
                {household.isOwner && !member.isOwner && (
                  <button
                    className="link"
                    aria-label={`Reset password for ${member.name}`}
                    onClick={() => makeResetCode(member.userId, member.name)}
                  >
                    Reset password
                  </button>
                )}
              </li>
            ))}
          </ul>
          {reset && (
            <section aria-live="polite">
              <h2>Password code for {reset.name}</h2>
              <p className="card code">{reset.code}</p>
              <p className="muted">
                On the sign-in screen, tap “Forgot password?” and enter this code. It works once, until{' '}
                {new Date(reset.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, and signs{' '}
                {reset.name} out on every other phone.
              </p>
            </section>
          )}
          {household.isOwner && <BackupCode status={household.backupCode ?? null} onMade={load} />}
          <h2>Invite code</h2>
          <p className="card code">{household.inviteCode}</p>
          <a
            className="button"
            href={whatsAppInvite(household.name, household.inviteCode)}
            target="_blank"
            rel="noreferrer"
          >
            <WhatsAppIcon />
            Invite by WhatsApp
          </a>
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
