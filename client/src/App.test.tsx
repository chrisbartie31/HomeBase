import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'
import { whenLabel } from './features/reminders/when'

// Live updates need a real server; the server tests cover them.
vi.mock('./api/live', () => ({ useLive: () => {} }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('asks a visitor to sign in', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })))
  render(<App />)

  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
})

test('asks a new person to join or create a household', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ displayName: 'Sam', household: null })))
  render(<App />)

  expect(await screen.findByRole('button', { name: 'Join household' })).toBeTruthy()
})

test('shows the shopping list and sends a new item with the app header', async () => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return json({ displayName: 'Mom', household: { name: 'Our home' } })
    if (init?.method === 'POST') return json({ id: '2' }, 201)
    return json([{ id: '1', name: 'Milk', quantity: '2 L', addedBy: 'Mom', checked: false }])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)

  expect(await screen.findByText('Milk')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Bread' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))

  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/shopping',
      expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'X-HomeBase': '1' }) }),
    ),
  )
})

test('saves a reminder for everyone', async () => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return json({ id: 'me', displayName: 'Mom', household: { name: 'Our home' } })
    if (path === '/api/household') return json({ members: [{ userId: 'me', name: 'Mom' }] })
    if (init?.method === 'POST') return json({ id: '1' }, 201)
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)

  fireEvent.click(await screen.findByRole('button', { name: 'Reminders' }))
  fireEvent.click(await screen.findByRole('button', { name: 'New reminder' }))
  fireEvent.change(screen.getByLabelText('What to remember'), { target: { value: 'Take bins out' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save reminder' }))

  await waitFor(() => {
    const sent = fetch.mock.calls.find(([path, init]) => path === '/api/reminders' && init?.method === 'POST')
    expect(JSON.parse(sent![1]!.body as string)).toMatchObject({
      title: 'Take bins out',
      repeat: 'Never',
      assigneeIds: [],
    })
  })
})

test('names nearby days', () => {
  const now = new Date(2026, 11, 16, 9, 0)

  expect(whenLabel(new Date(2026, 11, 16, 19, 0), now)).toContain('Today')
  expect(whenLabel(new Date(2026, 11, 17, 7, 0), now)).toContain('Tomorrow')
  expect(whenLabel(new Date(2026, 11, 15, 7, 0), now)).toContain('Yesterday')
})

const signedIn = { id: 'me', displayName: 'Mom', household: { name: 'Our home' } }
const milk = [{ id: '1', name: 'Milk', quantity: null, addedBy: 'Mom', checked: false }]

test('shows the saved list at once while the server is still waking', async () => {
  localStorage.setItem('homebase:me', JSON.stringify(signedIn))
  localStorage.setItem('homebase:shopping', JSON.stringify(milk))
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  render(<App />)

  expect(screen.getByText('Milk')).toBeTruthy()
  expect(screen.getByText('Updating…')).toBeTruthy()
})

test('forgets the saved list when the server says the session has ended', async () => {
  localStorage.setItem('homebase:me', JSON.stringify(signedIn))
  localStorage.setItem('homebase:shopping', JSON.stringify(milk))
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })))
  render(<App />)

  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
  expect(localStorage.length).toBe(0)
})

test('forgets everything saved on sign out', async () => {
  let out = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path === '/api/auth/logout') out = true
      if (out) return new Response(null, { status: path === '/api/me' ? 401 : 204 })
      if (path === '/api/me') return json(signedIn)
      if (path === '/api/household') return json({ name: 'Our home', inviteCode: 'ABC', isOwner: false, members: [] })
      return json(milk)
    }),
  )
  render(<App />)

  expect(await screen.findByText('Milk')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Family' }))
  expect(await screen.findByText('ABC')).toBeTruthy()
  // Who is signed in, the household, suggestions and both lists.
  await waitFor(() => expect(localStorage.length).toBe(5))

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))

  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
  expect(localStorage.length).toBe(0)
})

const added = [
  { name: 'Oat milk', quantity: null },
  { name: 'Milk', quantity: '2 L' },
  { name: 'Mince', quantity: null },
  { name: 'Bread', quantity: null },
]

test('suggests saved names while the server is waking, leaving out what is listed', () => {
  localStorage.setItem('homebase:me', JSON.stringify(signedIn))
  localStorage.setItem('homebase:shopping', JSON.stringify([{ ...milk[0], name: 'mince' }]))
  localStorage.setItem('homebase:suggestions', JSON.stringify(added))
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  render(<App />)
  expect(screen.queryByRole('list', { name: 'Suggestions' })).toBeNull()

  fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Mi' } })

  const offered = within(screen.getByRole('list', { name: 'Suggestions' })).getAllByRole('button')
  expect(offered.map((b) => b.textContent)).toEqual(['Milk2 L', 'Oat milk'])
})

test('adds a suggestion with its usual quantity in one tap', async () => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return json(signedIn)
    if (path === '/api/shopping/suggestions') return json(added)
    if (init?.method === 'POST') return json({ id: '2' }, 201)
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)

  fireEvent.change(await screen.findByLabelText('Item'), { target: { value: 'mil' } })
  fireEvent.click(await screen.findByRole('button', { name: /^Milk/ }))

  expect((screen.getByLabelText('Item') as HTMLInputElement).value).toBe('')
  await waitFor(() => {
    const sent = fetch.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(sent![1]!.body as string)).toMatchObject({ name: 'Milk', quantity: '2 L' })
  })
})

test('edits an item, sending only what changed', async () => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return json(signedIn)
    if (init?.method === 'PATCH') return new Response(null, { status: 204 })
    if (path === '/api/shopping/suggestions') return json([])
    return json([{ ...milk[0], name: 'Mlik', quantity: '2 L' }])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)

  fireEvent.click(await screen.findByRole('button', { name: 'Edit Mlik' }))
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Milk' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => {
    const sent = fetch.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(sent![0]).toBe('/api/shopping/1')
    expect(JSON.parse(sent![1]!.body as string)).toEqual({ name: 'Milk' })
  })
})

test('edits a reminder in the same form it was made with', async () => {
  const bins = { id: '7', title: 'Bins', dueAt: new Date(2030, 0, 31, 18, 30).toISOString(), repeat: 'Monthly', assigneeIds: ['me'] }
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return json(signedIn)
    if (path === '/api/household') return json({ members: [{ userId: 'me', name: 'Mom' }] })
    if (init?.method === 'PUT') return new Response(null, { status: 204 })
    return json(path === '/api/reminders' ? [bins] : [])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)

  fireEvent.click(await screen.findByRole('button', { name: 'Reminders' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Bins' }))
  expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2030-01-31')
  expect((screen.getByLabelText('Time') as HTMLInputElement).value).toBe('18:30')
  fireEvent.change(screen.getByLabelText('What to remember'), { target: { value: 'Take bins out' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() => {
    const sent = fetch.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(sent![0]).toBe('/api/reminders/7')
    expect(JSON.parse(sent![1]!.body as string)).toEqual({
      title: 'Take bins out',
      dueAt: bins.dueAt,
      repeat: 'Monthly',
      assigneeIds: ['me'],
    })
  })
})

const family = { id: 'me', displayName: 'Mom', household: { id: 'home', name: 'Our home' } }
const offline = () => Promise.reject(new TypeError('offline'))
const queued = () => JSON.parse(localStorage.getItem('homebase-waiting') ?? '[]')
const typeAndAdd = (name: string) => {
  fireEvent.change(screen.getByLabelText('Item'), { target: { value: name } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
}

/** A server that can be switched off, remembering what reached it. */
function shop(reply: (body: { name: string; clientId: string }) => Response | Promise<Response> = () => json({ id: 's1' }, 201)) {
  const server = { up: false, posts: [] as { name: string; clientId: string }[] }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (!server.up) return offline()
      if (path === '/api/me') return json(family)
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body as string)
        server.posts.push(body)
        return reply(body)
      }
      return json([])
    }),
  )
  localStorage.setItem('homebase:me', JSON.stringify(family))
  return server
}

test('keeps an item added without signal, and sends it after the app is reopened', async () => {
  const server = shop()
  render(<App />)
  typeAndAdd('Eggs')

  expect(screen.getByText('Eggs')).toBeTruthy()
  expect(screen.getByText('waiting to send')).toBeTruthy()
  expect((screen.getByLabelText('Item') as HTMLInputElement).value).toBe('')
  expect((screen.getByRole('button', { name: 'Edit Eggs' }) as HTMLButtonElement).disabled).toBe(true)

  // Let the try without signal fail before closing the app.
  await new Promise((done) => setTimeout(done))
  cleanup()
  server.up = true
  render(<App />)

  await waitFor(() => expect(queued()).toEqual([]))
  expect(server.posts).toMatchObject([{ name: 'Eggs', userId: 'me', householdId: 'home' }])
})

test('sends the same key again when a reply is lost', async () => {
  let lose = true
  const server = shop(() => (lose ? offline() : json({ received: true })))
  server.up = true
  render(<App />)
  typeAndAdd('Eggs')
  await waitFor(() => expect(server.posts).toHaveLength(1))
  expect(queued()).toHaveLength(1)

  lose = false
  // Sending is still finishing the failed try for a moment.
  await waitFor(() => {
    fireEvent(window, new Event('online'))
    expect(queued()).toEqual([])
  })
  expect(server.posts[1].clientId).toBe(server.posts[0].clientId)
})

test('sets a refused item aside and still sends the others', async () => {
  const server = shop((body) => (body.name === 'Bad' ? json({ detail: 'No such thing.' }, 400) : json({ id: 's2' }, 201)))
  render(<App />)
  typeAndAdd('Bad')
  typeAndAdd('Good')
  server.up = true

  await waitFor(() => {
    fireEvent(window, new Event('online'))
    expect(queued().map((w: { name: string }) => w.name)).toEqual(['Bad'])
  })
  expect(await screen.findByText('Not added. No such thing.')).toBeTruthy()

  fireEvent(window, new Event('online'))
  expect(server.posts.map((p) => p.name)).toEqual(['Bad', 'Good'])
})

test('keeps an item when something other than the server answers', async () => {
  const server = shop(() => new Response('<html>Sign in to Wi-Fi</html>', { headers: { 'content-type': 'text/html' } }))
  server.up = true
  render(<App />)
  typeAndAdd('Eggs')

  await waitFor(() => expect(server.posts).toHaveLength(1))
  expect(queued()).toHaveLength(1)
})

test('never shows or sends what another account left waiting', async () => {
  const server = shop()
  server.up = true
  localStorage.setItem(
    'homebase-waiting',
    JSON.stringify([{ userId: 'other', householdId: 'home', clientId: 'x', name: 'Secret', quantity: null }]),
  )
  render(<App />)
  typeAndAdd('Eggs')

  await waitFor(() => expect(server.posts).toHaveLength(1))
  expect(server.posts[0].name).toBe('Eggs')
  expect(screen.queryByText('Secret')).toBeNull()
})

test('removes a waiting item before it is sent', async () => {
  const server = shop()
  render(<App />)
  typeAndAdd('Eggs')
  fireEvent.click(screen.getByRole('button', { name: 'Remove Eggs' }))
  expect(screen.queryByText('Eggs')).toBeNull()

  // Leaving the app makes the removal final.
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  fireEvent(document, new Event('visibilitychange'))
  Reflect.deleteProperty(document, 'visibilityState')

  await waitFor(() => expect(queued()).toEqual([]))
  server.up = true
  fireEvent(window, new Event('online'))
  expect(server.posts).toEqual([])
})

test('throws away waiting items on sign out', async () => {
  localStorage.setItem('homebase:me', JSON.stringify(family))
  localStorage.setItem(
    'homebase-waiting',
    JSON.stringify([{ userId: 'me', householdId: 'home', clientId: 'x', name: 'Eggs', quantity: null }]),
  )
  let out = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/auth/logout') out = true
      if (out) return new Response(null, { status: path === '/api/me' ? 401 : 204 })
      if (path === '/api/me') return json(family)
      if (init?.method === 'POST') return offline()
      return json(path === '/api/household' ? { name: 'Our home', inviteCode: 'ABC', isOwner: false, members: [] } : [])
    }),
  )
  const agree = vi.fn(() => false)
  vi.stubGlobal('confirm', agree)
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Family' }))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(agree).toHaveBeenCalledWith(expect.stringContaining('not been sent yet'))
  expect(queued()).toHaveLength(1)

  agree.mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))

  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
  expect(queued()).toEqual([])
})

test('sets a new password with a code from the owner', async () => {
  let done = false
  const fetch = vi.fn(async (path: string, _init?: RequestInit) => {
    if (path === '/api/auth/reset') {
      done = true
      return new Response(null, { status: 204 })
    }
    if (!done) return new Response(null, { status: 401 })
    return json(path === '/api/me' ? signedIn : [])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)

  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'sam@example.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
  expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('sam@example.test')
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'ABCD2345' } })
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'a-new-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save new password' }))

  expect(await screen.findByLabelText('Item')).toBeTruthy()
  const sent = fetch.mock.calls.find(([path]) => path === '/api/auth/reset')
  expect(JSON.parse(sent![1]!.body as string)).toEqual({
    email: 'sam@example.test',
    code: 'ABCD2345',
    password: 'a-new-password',
  })
})

const openFamily = async (isOwner: boolean, backupCode: object | null = null) => {
  const fetch = vi.fn(async (path: string) => {
    if (path === '/api/me') return json(signedIn)
    if (path === '/api/household/members/sam/reset-code')
      return json({ code: 'WXYZ6789', expiresAt: new Date(2030, 0, 1, 14, 30).toISOString() })
    if (path === '/api/household/backup-code') return json({ code: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF' })
    if (path === '/api/household')
      return json({ name: 'Our home', inviteCode: 'ABC', isOwner, backupCode, members: [{ userId: 'me', name: 'Mom', isOwner: true }, { userId: 'sam', name: 'Sam', isOwner: false }] })
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Family' }))
  await screen.findByText('Sam')
  return fetch
}

test('shows the owner a one-time code, and never saves it on the phone', async () => {
  await openFamily(true)
  expect(screen.queryByRole('button', { name: 'Reset password for Mom' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Reset password for Sam' }))

  expect(await screen.findByText('WXYZ6789')).toBeTruthy()
  expect(JSON.stringify({ ...localStorage })).not.toContain('WXYZ6789')
})

test('offers password codes to the owner only', async () => {
  await openFamily(false)

  expect(screen.queryByRole('button', { name: 'Reset password for Sam' })).toBeNull()
  expect(screen.queryByText('Your backup code')).toBeNull()
})

test('shows a backup code once, after asking for the password', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const fetch = await openFamily(true)
  expect(screen.getByText(/cannot be reset, even while you are signed in/)).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Make a backup code' }))
  fireEvent.change(screen.getByLabelText('Your current password'), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Show my backup code' }))

  expect(await screen.findByText('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF')).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith(
    '/api/household/backup-code',
    expect.objectContaining({ body: JSON.stringify({ password: 'test-password' }) }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
  expect(writeText).toHaveBeenCalledWith('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF')
  expect(JSON.stringify({ ...localStorage })).not.toContain('AAAA')

  fireEvent.click(screen.getByRole('button', { name: 'I have saved it' }))
  expect(screen.queryByText('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF')).toBeNull()
  Reflect.deleteProperty(navigator, 'clipboard')
})

test('says when the backup code was made, and asks for a new one once it is used', async () => {
  const createdAt = new Date(2030, 0, 5, 12).toISOString()
  await openFamily(true, { createdAt, usedAt: null })
  expect(screen.getByText(/^Made on .*2030/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Replace backup code' })).toBeTruthy()

  cleanup()
  await openFamily(true, { createdAt, usedAt: createdAt })
  expect(await screen.findByText(/You have used your backup code/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Make a backup code' })).toBeTruthy()
})

test('opens the Family screen after a backup code is used', async () => {
  let done = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path === '/api/auth/reset') {
        done = true
        return json({ usedBackupCode: true })
      }
      if (!done) return new Response(null, { status: 401 })
      if (path === '/api/me') return json(signedIn)
      return json({ name: 'Our home', inviteCode: 'ABC', isOwner: true, members: [], backupCode: { createdAt: '2030-01-05', usedAt: '2030-02-05' } })
    }),
  )
  render(<App />)

  fireEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }))
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'mom@example.test' } })
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF' } })
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'a-new-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save new password' }))

  expect(await screen.findByText(/You have used your backup code/)).toBeTruthy()
})

const leaveApp = () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  fireEvent(document, new Event('visibilitychange'))
  Reflect.deleteProperty(document, 'visibilityState')
}

/** A list where Milk and Eggs are ticked and Bread is not. */
function trolley(clear: () => Response | Promise<Response>, tick: () => Response | Promise<Response> = () => new Response(null, { status: 204 })) {
  const item = (id: string, name: string, checked: boolean) => ({ id, name, quantity: null, addedBy: 'Mom', checked })
  const server = {
    items: [item('1', 'Milk', true), item('2', 'Eggs', true), item('3', 'Bread', false)],
    clears: [] as unknown[],
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/me') return json(family)
      if (path === '/api/household') return json({ name: 'Our home', inviteCode: 'ABC', isOwner: false, members: [] })
      if (path === '/api/shopping/suggestions') return json([])
      if (init?.method === 'PATCH') return tick()
      if (path === '/api/shopping/clear-trolley') {
        server.clears.push(JSON.parse(init!.body as string))
        return clear()
      }
      return json(server.items)
    }),
  )
  return server
}

test('clears the ticked items in one request, keeping one that was unticked meanwhile', async () => {
  const server = trolley(() => {
    server.items = server.items.slice(1).map((i) => ({ ...i, checked: false }))
    return json({ kept: ['2'] })
  })
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Clear trolley' }))

  expect(screen.getByText('Removed 2 items')).toBeTruthy()
  expect(screen.queryByText('Milk')).toBeNull()
  expect(screen.getByText('Bread')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Clear trolley' })).toBeNull()
  expect(server.clears).toEqual([])

  leaveApp()
  expect(await screen.findByText('Eggs')).toBeTruthy()
  expect(server.clears).toEqual([{ ids: ['1', '2'] }])
  expect(screen.queryByText('Milk')).toBeNull()
})

test('brings the whole trolley back with one Undo', async () => {
  const server = trolley(() => json({ kept: [] }))
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Clear trolley' }))
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

  expect(screen.getByText('Milk')).toBeTruthy()
  expect(screen.getByText('Eggs')).toBeTruthy()
  leaveApp()
  await new Promise((done) => setTimeout(done))
  expect(server.clears).toEqual([])
})

test.each([
  ['there is no signal', offline],
  ['a Wi-Fi sign-in page answers', () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })],
])('brings the trolley back and says so when %s', async (_, reply) => {
  trolley(reply)
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Clear trolley' }))
  // The message must reach someone who has moved to another screen.
  fireEvent.click(screen.getByRole('button', { name: 'Family' }))
  leaveApp()

  expect(await screen.findByText(/^Could not clear the trolley/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Shopping' }))
  expect(await screen.findByText('Milk')).toBeTruthy()
  expect(screen.getByText('Eggs')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'OK' }))
  expect(screen.queryByText(/^Could not clear the trolley/)).toBeNull()
})

test('lets a slow tick reach the server before clearing', async () => {
  let ticked: (reply: Response) => void = () => {}
  const server = trolley(() => json({ kept: [] }), () => new Promise((done) => (ticked = done)))
  render(<App />)
  fireEvent.click(await screen.findByRole('checkbox', { name: /^Bread/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Clear trolley' }))
  leaveApp()
  await new Promise((done) => setTimeout(done))
  expect(server.clears).toEqual([])

  ticked(new Response(null, { status: 204 }))
  await waitFor(() => expect(server.clears).toEqual([{ ids: ['1', '2', '3'] }]))
})

test('keeps a slow tick when the list reloads before it is saved', async () => {
  let ticked: (reply: Response) => void = () => {}
  const server = trolley(() => json({ kept: [] }), () => new Promise((done) => (ticked = done)))
  render(<App />)
  const box = (name: RegExp) => screen.getByRole('checkbox', { name }) as HTMLInputElement
  await screen.findByText('Bread')
  fireEvent.click(box(/^Bread/))
  // The list reloads, and Bread is not ticked there yet.
  server.items = server.items.map((i) => (i.id === '2' ? { ...i, name: 'Brown eggs' } : i))
  fireEvent(document, new Event('visibilitychange'))

  expect(await screen.findByText('Brown eggs')).toBeTruthy()
  expect(box(/^Bread/).checked).toBe(true)

  // A failure keeps it too, to send again later.
  ticked(new Response(null, { status: 500 }))
  await new Promise((done) => setTimeout(done, 50))
  expect(box(/^Bread/).checked).toBe(true)
})

test('leaves an item still waiting to be sent alone', async () => {
  localStorage.setItem(
    'homebase-waiting',
    JSON.stringify([{ userId: 'me', householdId: 'home', clientId: 'x', name: 'Rice', quantity: null, problem: 'No.' }]),
  )
  const server = trolley(() => {
    server.items = server.items.slice(2)
    return json({ kept: [] })
  })
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Clear trolley' }))
  leaveApp()

  await waitFor(() => expect(server.clears).toEqual([{ ids: ['1', '2'] }]))
  expect(screen.getByText('Rice')).toBeTruthy()
  expect(queued()).toHaveLength(1)
})

const balm = { id: 't1', name: 'Balm', quantity: '3', note: 'Red tin', addedBy: 'Sam', checked: false }

/** A server with both lists, that can be switched off. */
function bothLists() {
  const server = { up: true, thailand: [balm], sent: [] as { path: string; method: string; body: unknown }[] }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (!server.up) return offline()
      if (path === '/api/me') return json(family)
      if (init?.method && init.method !== 'GET') {
        server.sent.push({ path, method: init.method, body: init.body && JSON.parse(init.body as string) })
        if (path === '/api/thailand/clear-bought') return json({ kept: [] })
        return init.method === 'POST' ? json({ id: 'new' }, 201) : new Response(null, { status: 204 })
      }
      if (path === '/api/shopping/suggestions') return json([{ name: 'Balsamic vinegar', quantity: null }])
      return json(path === '/api/thailand' ? server.thailand : milk)
    }),
  )
  return server
}

const openThailand = async () => fireEvent.click(await screen.findByRole('button', { name: 'Thailand' }))

test('shows the Thailand list apart from shopping, with the note and who asked', async () => {
  bothLists()
  render(<App />)
  expect(await screen.findByText('Milk')).toBeTruthy()
  expect(screen.queryByLabelText('Note')).toBeNull()

  await openThailand()

  expect(await screen.findByText('Balm')).toBeTruthy()
  expect(screen.getByText('Red tin')).toBeTruthy()
  expect(screen.getByText('3, asked for by Sam')).toBeTruthy()
  expect(screen.queryByText('Milk')).toBeNull()
  // Shopping's suggestions stay in Shopping.
  fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Bals' } })
  expect(screen.queryByRole('list', { name: 'Suggestions' })).toBeNull()
})

test('keeps a Thailand item added without signal, and sends it to the Thailand list only', async () => {
  const server = bothLists()
  render(<App />)
  await openThailand()
  await screen.findByText('Balm')
  server.up = false
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: ' Size M ' } })
  typeAndAdd('Shirt')

  expect(screen.getByText('Size M')).toBeTruthy()
  expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('')
  // An older version of the app sends everything under this key to Shopping.
  expect(queued()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Shopping' }))
  expect(screen.queryByText('Shirt')).toBeNull()

  server.up = true
  await waitFor(() => {
    fireEvent(window, new Event('online'))
    expect(localStorage.getItem('homebase-waiting-thailand')).toBeNull()
  })
  expect(server.sent).toMatchObject([
    { path: '/api/thailand', method: 'POST', body: { name: 'Shirt', note: 'Size M', userId: 'me', householdId: 'home' } },
  ])
  expect(screen.queryByText('Shirt')).toBeNull()
})

test('edits only the note of a Thailand item', async () => {
  const server = bothLists()
  render(<App />)
  await openThailand()
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Balm' }))
  // The add bar, which has a Note field too, is hidden but still there.
  fireEvent.change(within(screen.getByRole('form', { name: 'Edit Balm' })).getByLabelText('Note'), { target: { value: 'Green tin' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => expect(server.sent).toEqual([{ path: '/api/thailand/t1', method: 'PATCH', body: { note: 'Green tin' } }]))
})

test('clears bought Thailand items without touching the trolley', async () => {
  const server = bothLists()
  server.thailand = [{ ...balm, checked: true }]
  render(<App />)
  await openThailand()
  expect(await screen.findByRole('heading', { name: 'Bought (1)' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Clear bought' }))
  leaveApp()

  await waitFor(() => expect(server.sent).toEqual([{ path: '/api/thailand/clear-bought', method: 'POST', body: { ids: ['t1'] } }]))
})
