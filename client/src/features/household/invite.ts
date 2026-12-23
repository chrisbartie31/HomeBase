// An invite link looks like https://…/#join=CODE. The part after # is never sent
// to a server, so the code stays out of its logs.
const KEY = 'homebase-invite'
let held = ''

/** Picks up the code from an invite link, and keeps it for this tab until it is used. */
export function takeInvite() {
  const code = /^#join=([a-z0-9]{1,8})$/i.exec(location.hash)?.[1].toUpperCase()
  if (location.hash.startsWith('#join=')) {
    history.replaceState(history.state, '', location.pathname + location.search)
  }
  try {
    if (code) sessionStorage.setItem(KEY, code)
    else held ||= sessionStorage.getItem(KEY) ?? ''
  } catch {
    // Storage is blocked: the code lasts until the page is reloaded.
  }
  if (code) held = code
  return held
}

export function forgetInvite() {
  held = ''
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // Nothing could have been saved.
  }
}

/** Opens WhatsApp with the invite written, ready to pick who gets it. */
export function whatsAppInvite(household: string, code: string) {
  const text = [
    `Join "${household}" on HomeBase, for our shared lists and reminders.`,
    `${location.origin}/#join=${encodeURIComponent(code)}`,
    `Family code: ${code}`,
    'Keep this message. On an iPhone you may need to type the code after adding HomeBase to your home screen.',
  ].join('\n\n')
  return `https://wa.me/?text=${encodeURIComponent(text)}`
}
