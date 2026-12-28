import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import code from '../public/sw.js?raw'

const html = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html' } })
const shell = (name: string) =>
  html(`<script type="module" crossorigin src="/assets/${name}.js"></script><link rel="stylesheet" href="/assets/${name}.css"><div id="root"></div>`)
const file = () => new Response('code', { headers: { 'content-type': 'text/javascript' } })

let site: (path: string) => Response | Promise<Response>
let asked: string[]
let saved: Map<string, Response>
let listeners: Record<string, (event: unknown) => void>

/** Asks the way the app does. */
const check = () =>
  new Promise<{ files?: string[] }>((resolve) =>
    listeners.message({ data: { check: true }, ports: [{ postMessage: resolve }], waitUntil: () => {} }),
  )

const open = async () => {
  let reply: Promise<Response> | undefined
  let after: Promise<unknown> | undefined
  listeners.fetch({
    request: { method: 'GET', url: 'http://localhost/', mode: 'navigate' },
    respondWith: (r: Promise<Response>) => (reply = r),
    waitUntil: (w: Promise<unknown>) => (after = w),
  })
  const text = await (await reply!).text()
  return { text, after }
}

beforeEach(async () => {
  asked = []
  saved = new Map()
  listeners = {}
  const cache = {
    match: async (path: string) => saved.get(path)?.clone(),
    put: async (path: string, response: Response) => void saved.set(path, response),
  }
  const self = { addEventListener: (name: string, listener: () => void) => (listeners[name] = listener) }
  const fetch = async (path: string) => {
    asked.push(path)
    return site(path)
  }
  new Function('self', 'caches', 'fetch', 'location', code)(self, { open: async () => cache }, fetch, { origin: 'http://localhost' })
  site = (path) => (path === '/' ? shell('old') : file())
  await check()
  asked = []
})
afterEach(() => vi.unstubAllGlobals())

test('names the files of a new version only once all of them are saved, and keeps the old ones', async () => {
  let arrive = () => {}
  site = (path) => (path === '/' ? shell('new') : path.endsWith('.css') ? new Promise((r) => (arrive = () => r(file()))) : file())
  let answer: { files?: string[] } | undefined
  void check().then((a) => (answer = a))
  await vi.waitFor(() => expect(asked).toContain('/assets/new.css'))
  await new Promise((r) => setTimeout(r, 20))
  expect(answer).toBeUndefined()
  expect((await open()).text).toContain('old.js')

  arrive()
  await vi.waitFor(() => expect(answer).toEqual({ files: ['/assets/new.js', '/assets/new.css'] }))
  expect([...saved.keys()].sort()).toEqual(['/', '/assets/new.css', '/assets/new.js', '/assets/old.css', '/assets/old.js'])
  expect((await open()).text).toContain('new.js')
})

const failures: Record<string, (path: string) => Response | Promise<Response>> = {
  'no connection': () => Promise.reject(new TypeError('offline')),
  'a Wi-Fi sign-in page': () => html('<form>Sign in to Wi-Fi</form>'),
  'a sleeping server': () => html('<div id="root">Waking up</div>'),
  'an error page': (path) => (path === '/' ? html('<div id="root"></div>', 502) : html('', 502)),
  'a redirected answer': () => Object.defineProperty(shell('new'), 'redirected', { value: true }),
  'a half-finished deploy with a file missing': (path) =>
    path === '/' ? shell('new') : path.endsWith('.css') ? new Response(null, { status: 404 }) : file(),
  'a half-finished deploy that answers with the page': (path) => (path === '/' ? shell('new') : shell('old')),
  'a connection lost halfway': (path) =>
    path === '/' ? shell('new') : path.endsWith('.css') ? Promise.reject(new TypeError('lost')) : file(),
}

test.each(Object.entries(failures))('%s says nothing and leaves the saved copy alone', async (_, reply) => {
  site = reply
  expect(await check()).toEqual({})
  const { text, after } = await open()
  await after
  expect(text).toContain('old.js')
  const again = await open()
  await again.after
  expect(again.text).toContain('old.js')

  // And it is not stuck afterwards.
  site = (path) => (path === '/' ? shell('new') : file())
  expect((await check()).files).toContain('/assets/new.js')
})

test('opening the app and checking at the same moment ask the server once', async () => {
  const { after } = await open()
  await Promise.all([after, check(), check()])
  expect(asked).toEqual(['/'])
})
