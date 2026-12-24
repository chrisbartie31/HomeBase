import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Item } from './api/lists'

vi.mock('./api/live', () => ({ useLive: () => {} }))
// Needs a real browser to draw with.
vi.mock('./features/thailand/shrink', () => ({ shrink: async () => new Blob(['small'], { type: 'image/jpeg' }) }))

const mom = { id: 'mom', displayName: 'Mom', household: { id: 'home', name: 'Our home' } }
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const page = () => new Response('<html>Sign in to Wi-Fi</html>', { headers: { 'content-type': 'text/html' } })
const picture = () => new Response('jpeg', { headers: { 'content-type': 'image/jpeg' } })

let server: { instead?: () => Response | Promise<Response>; signedOut?: boolean; items: Item[]; sent: string[]; types: unknown[]; photoReply: () => Response }
/** The browser's own store of files, which the test page does not have. */
let files: Map<string, Response>

const airplane = (on: boolean) => {
  Object.defineProperty(navigator, 'onLine', { value: !on, configurable: true })
  server.instead = on ? () => Promise.reject(new TypeError('offline')) : undefined
  fireEvent(window, new Event(on ? 'offline' : 'online'))
}

beforeEach(() => {
  server = {
    items: [
      { id: 'a', name: 'Balm', quantity: null, addedBy: 'Sam', checked: false, photos: ['p1'] },
      { id: 'b', name: 'Tea', quantity: null, addedBy: 'Sam', checked: false, photos: [] },
    ],
    sent: [],
    types: [],
    photoReply: picture,
  }
  files = new Map()
  const cache = {
    match: async (path: string) => files.get(path)?.clone(),
    put: async (path: string, response: Response) => void files.set(path, response),
    keys: async () => [...files.keys()].map((path) => ({ url: `http://localhost${path}` })),
    delete: async (request: { url: string }) => files.delete(new URL(request.url).pathname),
  }
  vi.stubGlobal('caches', { open: async () => cache, delete: async () => files.clear() })
  URL.createObjectURL = () => 'blob:photo'
  URL.revokeObjectURL = () => {}
  vi.stubGlobal('confirm', () => true)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (server.instead) return server.instead()
      if (path === '/api/auth/logout') server.signedOut = true
      if (server.signedOut) return new Response(null, { status: 401 })
      if (path === '/api/me') return json(mom)
      if (path === '/api/household') return json({ name: 'Our home', inviteCode: 'ABC', isOwner: false, members: [] })
      const method = init?.method ?? 'GET'
      const [, item, id] = /^\/api\/thailand\/(?:(\w+)\/)?photos\/(.+)$/.exec(path) ?? []
      if (id && method === 'GET') return server.photoReply()
      if (id) {
        server.sent.push(`${method} ${item ?? id}`)
        server.types.push((init!.headers as Record<string, string>)['Content-Type'])
        server.items = server.items.map((i) => ({
          ...i,
          photos: method === 'DELETE' ? i.photos!.filter((p) => p !== id) : i.id === item ? [...i.photos!, id] : i.photos,
        }))
        return new Response(null, { status: 204 })
      }
      return json(path === '/api/thailand' ? server.items : [])
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'onLine')
  localStorage.clear()
})

async function open(tab = 'Thailand') {
  cleanup()
  vi.resetModules()
  const { default: App } = await import('./App')
  render(<App />)
  if (tab) {
    fireEvent.click(await screen.findByRole('button', { name: tab }))
    await screen.findByText('Balm')
  }
}

const drawn = (name: string) => screen.getByRole('button', { name }).querySelector('img')
const choose = (name: string, count = 1) =>
  fireEvent.change(screen.getByLabelText(`Add photo of ${name}`), {
    target: { files: Array.from({ length: count }, () => new File(['big'], 'photo.jpg', { type: 'image/jpeg' })) },
  })

test('adds a photo to one item, and keeps a copy on this phone', async () => {
  await open()
  choose('Tea')

  await waitFor(() => expect(drawn('Photo 1 of Tea')).toBeTruthy())
  expect(server.sent).toEqual(['PUT b'])
  expect(server.types).toEqual(['image/jpeg'])
  expect(files.has(`/api/thailand/photos/${server.items[1].photos![0]}`)).toBe(true)
  expect(screen.queryByRole('button', { name: 'Photo 2 of Balm' })).toBeNull()
})

test('shows photos with no connection, even if Thailand was never opened before', async () => {
  await open('')
  await waitFor(() => expect(files.has('/api/thailand/photos/p1')).toBe(true))
  airplane(true)
  await open()

  await waitFor(() => expect(drawn('Photo 1 of Balm')).toBeTruthy())
  fireEvent.click(screen.getByRole('button', { name: 'Photo 1 of Balm' }))
  expect(screen.getByRole('dialog', { name: 'Photo of Balm' }).querySelector('img')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Close photo' }))
  expect(screen.queryByRole('dialog')).toBeNull()

  choose('Tea')
  expect(screen.getByRole('alert').textContent).toMatch(/^Adding a photo needs a connection/)
  expect(server.sent).toEqual([])
})

test('never saves a Wi-Fi sign-in page as a photo, and fetches the photo later', async () => {
  server.photoReply = page
  await open()
  await new Promise((done) => setTimeout(done, 30))
  expect(files.size).toBe(0)
  expect(drawn('Photo 1 of Balm')).toBeNull()

  server.photoReply = picture
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(drawn('Photo 1 of Balm')).toBeTruthy())
})

test('says so when a photo could not be sent', async () => {
  await open()
  server.instead = page
  choose('Tea')

  expect((await screen.findByRole('alert')).textContent).toMatch(/^The photo was not sent/)
  expect(screen.queryByRole('button', { name: 'Photo 1 of Tea' })).toBeNull()
  expect(screen.queryByRole('status', { name: 'Sending photo' })).toBeNull()
})

test('takes four photos at most', async () => {
  await open()
  choose('Tea', 6)

  expect((await screen.findByRole('alert')).textContent).toMatch(/up to 4 photos/)
  await waitFor(() => expect(screen.getAllByRole('button', { name: /of Tea$/ })).toHaveLength(4))
  expect(server.sent).toHaveLength(4)
  expect(screen.queryByLabelText('Add photo of Tea')).toBeNull()
})

test('removes a photo, also from the phone', async () => {
  await open()
  await waitFor(() => expect(files.size).toBe(1))
  fireEvent.click(screen.getByRole('button', { name: 'Photo 1 of Balm' }))
  fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }))

  await waitFor(() => expect(screen.queryByRole('button', { name: 'Photo 1 of Balm' })).toBeNull())
  expect(server.sent).toEqual(['DELETE p1'])
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(files.size).toBe(0))
})

test('deletes the photos from the phone on sign out', async () => {
  await open()
  await waitFor(() => expect(files.size).toBe(1))
  fireEvent.click(screen.getByRole('button', { name: 'Family' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))

  expect(await screen.findByLabelText('Password')).toBeTruthy()
  expect(files.size).toBe(0)
})
