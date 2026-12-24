import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Item } from './api/lists'

// Live updates need a real server; the server tests cover them.
vi.mock('./api/live', () => ({ useLive: () => {} }))

const mom = { id: 'mom', displayName: 'Mom', household: { id: 'home', name: 'Our home' } }
const dad = { ...mom, id: 'dad', displayName: 'Dad' }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const page = (status = 200) => new Response('<html>Sign in to Wi-Fi</html>', { status, headers: { 'content-type': 'text/html' } })
const offline = () => Promise.reject(new TypeError('offline'))
const item = (id: string, name: string, more: Partial<Item> = {}): Item => ({ id, name, quantity: null, note: null, addedBy: 'Sam', checked: false, ...more })

type Sent = { method: string; path: string; body: Record<string, unknown> }
type Reply = () => Response | Promise<Response>

/** Behaves like the real server for the calls these tests need. */
let server: {
  /** Answers everything instead of the server. */
  instead?: Reply
  /** Answers one change, after the server has or has not made it. */
  onChange?: (sent: Sent, make: () => Response) => Response | Promise<Response>
  onList?: (path: string) => Response | Promise<Response> | undefined
  me?: typeof mom
  shopping: Item[]
  thailand: Item[]
  adds: Map<unknown, string>
  sent: Sent[]
}

function answer(path: string, init?: RequestInit): Response | Promise<Response> {
  if (server.instead) return server.instead()
  if (path === '/api/auth/login') {
    server.me = JSON.parse(init!.body as string).email === 'dad@example.test' ? dad : mom
    return new Response(null, { status: 204 })
  }
  if (path === '/api/auth/logout') {
    server.me = undefined
    return new Response(null, { status: 204 })
  }
  if (!server.me) return new Response(null, { status: 401 })
  if (path === '/api/me') return json(server.me)
  if (path === '/api/household') return json({ name: 'Our home', inviteCode: 'ABC', isOwner: false, members: [] })
  if (path === '/api/shopping/suggestions') return json([])
  const [, , list, id] = path.split('/') as [string, string, 'shopping' | 'thailand', string?]
  if (!init?.method || init.method === 'GET') return server.onList?.(path) ?? json(server[list])

  const sent = { method: init.method, path, body: init.body ? JSON.parse(init.body as string) : {} }
  server.sent.push(sent)
  const make = () => {
    const { userId, clientId, checked, name, quantity = null, note = null, ids } = sent.body as Record<string, never>
    if (userId && userId !== server.me!.id) return json({ detail: 'This was done from a different account.' }, 403)
    if (ids) {
      server[list] = server[list].filter((i) => !(ids as string[]).includes(i.id))
      return json({ kept: [] })
    }
    if (sent.method === 'POST') {
      const known = server.adds.get(clientId)
      if (known) return json({ received: true, id: known })
      const made = `s${server.adds.size + 1}`
      server.adds.set(clientId, made)
      server[list] = [...server[list], item(made, name, { quantity, note, addedBy: 'Mom' })]
      return json({ id: made }, 201)
    }
    if (!server[list].some((i) => i.id === id)) return json({ detail: 'That item is no longer on the list.' }, 404)
    if (sent.method === 'PATCH') server[list] = server[list].map((i) => (i.id === id ? { ...i, checked } : i))
    else server[list] = server[list].filter((i) => i.id !== id)
    return new Response(null, { status: 204 })
  }
  return server.onChange ? server.onChange(sent, make) : make()
}

const airplane = (on: boolean) => {
  Object.defineProperty(navigator, 'onLine', { value: !on, configurable: true })
  server.instead = on ? offline : undefined
  fireEvent(window, new Event(on ? 'offline' : 'online'))
}

/** Opens the app with nothing in memory, as after closing it completely. */
async function open(tab = 'Thailand') {
  cleanup()
  vi.resetModules()
  const { default: App } = await import('./App')
  render(<App />)
  if (tab) fireEvent.click(await screen.findByRole('button', { name: tab }))
}

const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}`) }) as HTMLInputElement
const pause = (ms = 30) => new Promise((done) => setTimeout(done, ms))
const ticks = () => JSON.parse(localStorage.getItem('homebase-ticks') ?? '[]')
const patches = () => server.sent.filter((s) => s.method === 'PATCH')
const again = () => fireEvent(window, new Event('online'))
const synced = () =>
  waitFor(() => {
    again()
    expect(ticks()).toEqual([])
  })

beforeEach(() => {
  server = {
    me: mom,
    shopping: [item('m', 'Milk')],
    thailand: [item('a', 'Balm', { quantity: '3', note: 'Red tin' }), item('b', 'Tea'), item('c', 'Shirt')],
    adds: new Map(),
    sent: [],
  }
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => answer(path, init)))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'onLine')
  localStorage.clear()
})

test('ticks made offline survive closing the app many times, and are sent once each as they ended up', async () => {
  // The Thailand tab was never opened while there was a connection.
  await open('')
  await waitFor(() => expect(localStorage.getItem('homebase:thailand')).toContain('Balm'))
  airplane(true)

  await open()
  fireEvent.click(box('Balm'))
  fireEvent.click(box('Tea'))
  await open()
  expect([box('Balm').checked, box('Tea').checked, box('Shirt').checked]).toEqual([true, true, false])
  fireEvent.click(box('Tea'))
  fireEvent.click(box('Shirt'))
  await open('Shopping')
  fireEvent.click(box('Milk'))
  for (let day = 0; day < 5; day++) await open()
  expect([box('Balm').checked, box('Tea').checked, box('Shirt').checked]).toEqual([true, false, true])
  expect(server.sent).toEqual([])
  expect(screen.queryByRole('alert')).toBeNull()

  airplane(false)
  await synced()
  expect(patches()).toEqual([
    { method: 'PATCH', path: '/api/thailand/a', body: { checked: true, userId: 'mom', householdId: 'home' } },
    { method: 'PATCH', path: '/api/thailand/c', body: { checked: true, userId: 'mom', householdId: 'home' } },
    { method: 'PATCH', path: '/api/shopping/m', body: { checked: true, userId: 'mom', householdId: 'home' } },
  ])
  expect(server.thailand.map((i) => i.checked)).toEqual([true, false, true])
  await open()
  expect(box('Balm').checked).toBe(true)
})

test('a refresh never undoes a tick, not even for a moment', async () => {
  await open()
  await screen.findByText('Balm')
  await pause()
  const seen: boolean[] = []
  const watch = new MutationObserver(() => seen.push(box('Balm').checked))
  watch.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true })

  let sent: () => void = () => {}
  server.onChange = (_, make) => new Promise((done) => (sent = () => done(make())))
  fireEvent.click(box('Balm'))
  // One refresh comes back before the tick is there, and one asked for before it comes back after.
  server.thailand = server.thailand.map((i) => (i.id === 'b' ? { ...i, name: 'Green tea' } : i))
  again()
  expect(await screen.findByText('Green tea')).toBeTruthy()
  const late: (() => void)[] = []
  const old = JSON.stringify(server.thailand)
  server.onList = () => new Promise((done) => late.push(() => done(json(JSON.parse(old)))))
  again()
  await waitFor(() => expect(late.length).toBeGreaterThan(0))
  server.onList = undefined
  sent()
  await waitFor(() => expect(ticks()).toEqual([]))
  late.forEach((reply) => reply())
  await pause()

  watch.disconnect()
  expect(seen.length).toBeGreaterThan(0)
  expect(seen).not.toContain(false)
  expect(box('Balm').checked).toBe(true)
})

test('an item someone removed does not hold up the others, and their edits stay', async () => {
  await open()
  await screen.findByText('Balm')
  airplane(true)
  fireEvent.click(box('Balm'))
  fireEvent.click(box('Tea'))
  server.thailand = [item('b', 'Green tea', { quantity: '2', note: 'Loose' }), item('c', 'Shirt')]

  airplane(false)
  await synced()

  expect(server.thailand[0]).toEqual(item('b', 'Green tea', { quantity: '2', note: 'Loose', checked: true }))
  expect(await screen.findByText('Green tea')).toBeTruthy()
  expect(box('Green tea').checked).toBe(true)
  expect(screen.queryByText('Balm')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a tick taken back offline is not sent, so it cannot undo what someone else ticked', async () => {
  await open()
  await screen.findByText('Balm')
  airplane(true)
  fireEvent.click(box('Balm'))
  await pause()
  fireEvent.click(box('Balm'))
  server.thailand = server.thailand.map((i) => ({ ...i, checked: true }))

  airplane(false)
  await waitFor(() => expect(box('Balm').checked).toBe(true))
  expect(server.sent).toEqual([])
})

test('a tick taken back after a lost reply is sent, even if the phone wrongly says it is offline', async () => {
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  await open()
  await screen.findByText('Balm')
  await pause()
  server.onChange = (_, make) => {
    make()
    return offline()
  }
  fireEvent.click(box('Balm'))
  await waitFor(() => expect(server.thailand[0].checked).toBe(true))
  await pause()
  server.onChange = undefined
  fireEvent.click(box('Balm'))

  await synced()
  expect(server.thailand[0].checked).toBe(false)
})

test('a tick taken back while it is being sent still ends up unticked', async () => {
  await open()
  await screen.findByText('Balm')
  let sent: () => void = () => {}
  server.onChange = (_, make) => new Promise((done) => (sent = () => done(make())))
  fireEvent.click(box('Balm'))
  fireEvent.click(box('Balm'))
  server.onChange = undefined
  sent()

  await synced()
  expect(patches().map((s) => s.body.checked)).toEqual([true, false])
  expect(server.thailand[0].checked).toBe(false)
  expect(box('Balm').checked).toBe(false)
})

test.each([false, true])('an item added and ticked offline arrives ticked (first reply lost: %s)', async (lost) => {
  await open()
  await screen.findByText('Balm')
  airplane(true)
  fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Mango' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  fireEvent.click(box('Mango'))
  await open()
  expect(box('Mango').checked).toBe(true)

  let losing = lost
  server.onChange = (sent, make) => {
    const reply = make()
    if (sent.method !== 'POST' || !losing) return reply
    losing = false
    return offline()
  }
  airplane(false)
  await synced()

  expect(server.thailand.filter((i) => i.name === 'Mango')).toEqual([item('s1', 'Mango', { addedBy: 'Mom', checked: true })])
  await waitFor(() => expect(screen.getAllByText('Mango')).toHaveLength(1))
  expect(box('Mango').checked).toBe(true)
  expect(localStorage.getItem('homebase-waiting-thailand')).toBeNull()
})

test('clearing also clears an item that was added and ticked offline', async () => {
  await open()
  await screen.findByText('Balm')
  airplane(true)
  fireEvent.change(screen.getByLabelText('Item'), { target: { value: 'Mango' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  fireEvent.click(box('Mango'))
  await pause()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  server.instead = undefined
  fireEvent.click(screen.getByRole('button', { name: 'Clear bought' }))
  // Leaving the app makes it final.
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  fireEvent(document, new Event('visibilitychange'))
  Reflect.deleteProperty(document, 'visibilityState')

  await waitFor(() => expect(server.sent.at(-1)).toMatchObject({ path: '/api/thailand/clear-bought', body: { ids: ['s1'] } }))
  await pause()
  expect(server.thailand.map((i) => i.name)).toEqual(['Balm', 'Tea', 'Shirt'])
  expect(screen.queryByText('Mango')).toBeNull()
})

test.each<[string, Reply]>([
  ['a Wi-Fi sign-in page', () => page()],
  ['a Wi-Fi sign-in page that says not found', () => page(404)],
  ['a Wi-Fi sign-in page that says not signed in', () => page(401)],
  ['a host that does not know the app', () => new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } })],
  ['a server error', () => json({ title: 'Oops' }, 500)],
  ['a server that is still waking', () => page(503)],
])('keeps the lists and ticks through %s', async (_, reply) => {
  await open()
  await screen.findByText('Balm')
  await waitFor(() => expect(localStorage.getItem('homebase:thailand')).toContain('Balm'))
  server.instead = reply
  fireEvent.click(box('Balm'))
  again()
  await pause()
  await open()
  await pause()

  expect(box('Balm').checked).toBe(true)
  expect(box('Tea').checked).toBe(false)
  expect(ticks()).toHaveLength(1)

  server.instead = undefined
  await open()
  await synced()
  expect(server.thailand[0].checked).toBe(true)
})

async function signIn(email: string) {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Thailand' }))
  await screen.findByText('Balm')
}

test('an expired sign-in keeps ticks for the same person, and never gives them to another', async () => {
  await open()
  await screen.findByText('Balm')
  airplane(true)
  fireEvent.click(box('Balm'))
  await pause()
  server.me = undefined
  airplane(false)
  // The app was open all along, and still asks them to sign in.
  await screen.findByLabelText('Password')
  expect(ticks()).toHaveLength(1)

  await signIn('dad@example.test')
  again()
  await pause()
  expect(box('Balm').checked).toBe(false)
  expect(patches().every((s) => s.body.userId === 'mom')).toBe(true)
  expect(server.thailand[0].checked).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Family' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))

  await signIn('mom@example.test')
  await synced()
  expect(server.thailand[0].checked).toBe(true)
})

test('ticks are never sent as someone who signed in on another page', async () => {
  await open()
  await screen.findByText('Balm')
  airplane(true)
  fireEvent.click(box('Balm'))
  await pause()
  server.me = dad
  airplane(false)

  await waitFor(() => expect(box('Balm').checked).toBe(false))
  expect(server.thailand[0].checked).toBe(false)
  expect(ticks()).toMatchObject([{ userId: 'mom', id: 'a', checked: true }])
})

test('says quietly what is waiting, and when it has been sent', async () => {
  await open()
  await screen.findByText('Balm')
  airplane(true)
  fireEvent.click(box('Balm'))
  fireEvent.click(box('Tea'))

  expect(within(box('Balm').closest('li')!).getByText(/waiting to send/)).toBeTruthy()
  expect(await screen.findByText('Offline. 2 changes waiting to send', {}, { timeout: 2000 })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()

  airplane(false)
  expect(await screen.findByText('All changes sent')).toBeTruthy()
  expect(screen.queryByText(/waiting to send/)).toBeNull()
})

test('editing, removing and clearing say they need a connection', async () => {
  server.thailand = server.thailand.map((i) => ({ ...i, checked: i.id === 'c' }))
  await open()
  await screen.findByText('Balm')
  airplane(true)
  await waitFor(() => expect(screen.getByText(/^Offline/)).toBeTruthy())

  for (const [button, says] of [
    ['Edit Balm', /^Editing needs a connection/],
    ['Remove Balm', /^Removing needs a connection/],
    ['Clear bought', /^Clear bought needs a connection/],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(screen.getByRole('alert').textContent).toMatch(says)
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
  }
  expect(screen.getByText('Balm')).toBeTruthy()
  expect(screen.getByText('Shirt')).toBeTruthy()
  expect(screen.queryByRole('form', { name: 'Edit Balm' })).toBeNull()
})

test('an edit that cannot be sent opens again and says why', async () => {
  await open()
  await screen.findByText('Balm')
  fireEvent.click(screen.getByRole('button', { name: 'Edit Balm' }))
  const form = () => within(screen.getByRole('form', { name: 'Edit Balm' }))
  fireEvent.change(form().getByLabelText('Name'), { target: { value: 'Tiger balm' } })
  server.instead = page
  fireEvent.click(form().getByRole('button', { name: 'Save' }))

  expect(await screen.findByText(/^Not saved. Editing needs a connection/)).toBeTruthy()
  expect((form().getByLabelText('Name') as HTMLInputElement).value).toBe('Tiger balm')
  expect(localStorage.getItem('homebase:thailand')).not.toContain('Tiger')
})
