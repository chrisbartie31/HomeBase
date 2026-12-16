import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'

// Live updates need a real server; the server tests cover them.
vi.mock('./api/live', () => ({ useLive: () => {} }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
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
