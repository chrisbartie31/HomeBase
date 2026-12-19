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
  expect(localStorage.length).toBe(4)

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
  expect(offered.map((b) => b.textContent)).toEqual(['Milk2 L+', 'Oat milk+'])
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
    expect(JSON.parse(sent![1]!.body as string)).toEqual({ name: 'Milk', quantity: '2 L' })
  })
})
