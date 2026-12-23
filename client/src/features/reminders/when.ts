export function whenLabel(due: Date, now = new Date()) {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((day(due) - day(now)) / 86_400_000)
  const time = due.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })

  if (days === 0) return `Today, ${time}`
  if (days === 1) return `Tomorrow, ${time}`
  if (days === -1) return `Yesterday, ${time}`
  const year = due.getFullYear() === now.getFullYear() ? undefined : ('numeric' as const)
  return `${due.toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', year })}, ${time}`
}

const two = (n: number) => String(n).padStart(2, '0')

/** What the date and time fields hold for a moment, on this phone's clock. */
export const dateField = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
export const timeField = (at: Date) => `${two(at.getHours())}:${two(at.getMinutes())}`

export type QuickTime = { label: string; time?: string; at: Date }

/** The one-tap times that are still ahead of `now`. */
export function quickTimes(now = new Date()): QuickTime[] {
  // Date rolls a day past the end of the month or year over by itself.
  const on = (days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour)
  const fixed = (label: string, at: Date): QuickTime => ({ label, time: timeField(at), at })

  return [
    { label: 'In 1 hour', at: new Date(now.getTime() + 3_600_000) },
    // Only between midnight and 08:00, when "tomorrow morning" alone could be misread.
    fixed('This morning', on(0, 8)),
    fixed('Tonight', on(0, 19)),
    fixed('Tomorrow morning', on(1, 8)),
  ].filter(({ at }) => at > now)
}
