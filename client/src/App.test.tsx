import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('says it is connected when the health check passes', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
  render(<App />)

  expect(await screen.findByText('Connected to the server')).toBeTruthy()
})

test('says it cannot reach the server when the request fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  render(<App />)

  expect(await screen.findByText('Cannot reach the server')).toBeTruthy()
})
