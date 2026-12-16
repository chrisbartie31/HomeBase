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
