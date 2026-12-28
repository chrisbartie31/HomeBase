import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('./api/live', () => ({ useLive: () => {} }))
let shrunk = () => {}
vi.mock('./features/thailand/shrink', () => ({
  shrink: () => new Promise((r) => (shrunk = () => r(new Blob(['small'], { type: 'image/jpeg' })))),
}))

const mom = { id: 'mom', displayName: 'Mom', household: { id: 'home', name: 'Our home' } }
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const OLD = ['/assets/old.js', '/assets/old.css']
const NEW = ['/assets/new.js', '/assets/new.css']

/** What sw.js says when asked. */
let saved: { files?: string[] }
let checks: number
let worker: EventTarget & { controller: unknown }
let answerDelete: (() => void) | undefined
const reload = vi.fn()

/** Lets promises and timers run. In steps, because React only draws at the end of each `act`. */
async function pass(ms: number) {
  const step = Math.max(100, ms / 100)
  for (let done = 0; done < ms; done += step) await act(() => vi.advanceTimersByTimeAsync(step))
}
const message = () => screen.queryByRole('button', { name: /New version ready/ })
const comeBack = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')))

async function open() {
  cleanup()
  vi.resetModules()
  const { default: App } = await import('./App')
  render(<App />)
  await pass(1500)
}

beforeEach(() => {
  vi.useFakeTimers()
  saved = { files: NEW }
  checks = 0
  answerDelete = undefined
  document.head.innerHTML = `<script type="text/plain" src="${OLD[0]}"></script><link href="${OLD[1]}">`
  vi.stubGlobal(
    'MessageChannel',
    class {
      port1 = { onmessage: undefined as undefined | ((e: unknown) => void), close() {} }
      port2 = { postMessage: (data: unknown) => this.port1.onmessage?.({ data }) }
    },
  )
  const controller = {
    postMessage: (_: unknown, [port]: { postMessage: (data: unknown) => void }[]) => {
      checks++
      port.postMessage(saved)
    },
  }
  Object.defineProperty(navigator, 'serviceWorker', {
    value: (worker = Object.assign(new EventTarget(), { controller })),
    configurable: true,
  })
  vi.stubGlobal('location', { search: '', hash: '', pathname: '/', origin: 'http://localhost', href: 'http://localhost/', reload })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/me') return json(mom)
      if (path === '/api/household') return json({ name: 'Our home', inviteCode: 'ABC', isOwner: false, members: [] })
      if (init?.method === 'PATCH') throw new TypeError('offline')
      if (init?.method === 'DELETE') await new Promise<void>((r) => (answerDelete = r))
      if (init?.method && init.method !== 'GET') return new Response(null, { status: 204 })
      if (path === '/api/shopping' || path === '/api/thailand')
        return json([{ id: 'm', name: 'Milk', quantity: null, addedBy: 'Sam', checked: false }])
      return json([])
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
  document.head.innerHTML = ''
  localStorage.clear()
  sessionStorage.clear()
  reload.mockClear()
})

test('says so politely, reloads only when tapped, and comes back to the same tab with the tick', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Thailand' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /^Milk/ }))
  await pass(1500)
  expect(message()!.closest('[role=status]')).not.toBeNull()
  await pass(60 * 60_000)
  expect(reload).not.toHaveBeenCalled()

  fireEvent.click(message()!)
  expect(reload).toHaveBeenCalledTimes(1)
  saved = { files: NEW }
  document.head.innerHTML = `<script type="text/plain" src="${NEW[0]}"></script><link href="${NEW[1]}">`
  await open()
  expect(screen.getByRole('heading', { name: 'Thailand' })).toBeTruthy()
  expect((screen.getByRole('checkbox', { name: /^Milk/ }) as HTMLInputElement).checked).toBe(true)
  expect(message()).toBeNull()

  // The next full open is an ordinary one again.
  await open()
  expect(screen.getByRole('heading', { name: 'Shopping' })).toBeTruthy()
})

test('says nothing for the same version, or when the check failed', async () => {
  saved = { files: [...OLD].reverse() }
  await open()
  expect(message()).toBeNull()
  saved = {}
  await pass(30 * 60_000)
  expect(message()).toBeNull()
})

test('checks on opening, on coming back and now and then, but not in bursts', async () => {
  saved = { files: OLD }
  await open()
  expect(checks).toBe(1)
  for (let i = 0; i < 20; i++) await comeBack()
  expect(checks).toBe(1)
  await pass(60 * 60_000)
  expect(checks).toBeGreaterThan(3)
  expect(checks).toBeLessThan(8)

  // After a failure it tries again sooner, still not at once.
  saved = {}
  await pass(11 * 60_000)
  const before = checks
  for (let i = 0; i < 20; i++) await comeBack()
  expect(checks).toBe(before)
  saved = { files: NEW }
  await pass(2 * 60_000)
  expect(message()).not.toBeNull()
})

test('asks again when a new sw.js takes over from one that never answers', async () => {
  const { controller } = worker
  worker.controller = { postMessage() {} }
  await open()
  worker.controller = controller
  await act(async () => void worker.dispatchEvent(new Event('controllerchange')))
  await pass(1500)
  expect(message()).not.toBeNull()
})

test('dismissing it lasts until someone comes back to the app', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
  await pass(60 * 60_000)
  expect(message()).toBeNull()
  await comeBack()
  await pass(1500)
  expect(message()).not.toBeNull()
})

test('waits for the Undo message, and then until the server has the removal', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Remove Milk' }))
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
  expect(message()).toBeNull()
  await pass(8000)
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  expect(message()).toBeNull()
  answerDelete!()
  await pass(1500)
  expect(message()).not.toBeNull()
})

test('stays away while something is being typed or a form is open', async () => {
  await open()
  const box = screen.getByRole('textbox', { name: 'Item' })
  fireEvent.focus(box)
  expect(message()).toBeNull()
  fireEvent.change(box, { target: { value: 'Bre' } })
  fireEvent.blur(box)
  await pass(1500)
  expect(message()).toBeNull()
  fireEvent.change(box, { target: { value: '' } })
  await pass(1500)
  expect(message()).not.toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Edit Milk' }))
  expect(message()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reminders' }))
  await pass(1500)
  expect(message()).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'New reminder' }))
  await pass(1500)
  expect(message()).toBeNull()
})

test('waits for a photo, also after switching tabs', async () => {
  URL.createObjectURL = () => 'blob:photo'
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Thailand' }))
  fireEvent.change(screen.getByLabelText('Add photo of Milk'), { target: { files: [new File(['x'], 'x.jpg')] } })
  expect(message()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Shopping' }))
  await pass(5000)
  expect(message()).toBeNull()
  shrunk()
  await pass(2000)
  expect(message()).not.toBeNull()
})

test('waits while the phone will not store a tick', async () => {
  await open()
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full')
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /^Milk/ }))
  await pass(1500)
  expect(message()).toBeNull()
  setItem.mockRestore()
})
