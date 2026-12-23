import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ReminderForm, type Reminder } from './ReminderForm'

const fetch = vi.fn(async () => new Response(null, { status: 204 }))

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 16, 18, 30))
  vi.stubGlobal('fetch', fetch)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fetch.mockClear()
})

const open = (reminder?: Reminder) => render(<ReminderForm members={[]} myId="me" reminder={reminder} onClose={() => {}} />)
const button = (name: RegExp) => screen.getByRole('button', { name })
const pressed = (name: RegExp) => button(name).getAttribute('aria-pressed')
const fields = () => ['Date', 'Time'].map((label) => (screen.getByLabelText(label) as HTMLInputElement).value).join(' ')

test('fills in a one-tap time without saving, until the time is changed by hand', () => {
  open()
  expect(pressed(/^Tonight/)).toBe('false')
  fireEvent.click(button(/^Tonight/))
  expect(fields()).toBe('2026-12-16 19:00')
  expect(pressed(/^Tonight/)).toBe('true')
  expect(fetch).not.toHaveBeenCalled()

  fireEvent.click(button(/^Tomorrow morning/))
  expect(fields()).toBe('2026-12-17 08:00')
  expect(pressed(/^Tonight/)).toBe('false')
  expect(pressed(/^Tomorrow morning/)).toBe('true')

  fireEvent.change(screen.getByLabelText('Time'), { target: { value: '09:15' } })
  expect(pressed(/^Tomorrow morning/)).toBe('false')
  expect(fields()).toBe('2026-12-17 09:15')
})

test('counts the hour from the tap, not from when the form opened', () => {
  open()
  vi.setSystemTime(new Date(2026, 11, 31, 23, 20))
  fireEvent.click(button(/^In 1 hour/))
  expect(fields()).toBe('2027-01-01 00:20')
})

test('never fills in a time that passed while the form was open', () => {
  open()
  const before = fields()
  vi.setSystemTime(new Date(2026, 11, 16, 19, 5))
  fireEvent.click(button(/^Tonight/))
  expect(fields()).toBe(before)
  expect(screen.queryByRole('button', { name: /^Tonight/ })).toBeNull()
})

test('takes tonight away by itself, and unmarks tomorrow after midnight', () => {
  open()
  fireEvent.click(button(/^Tomorrow morning/))
  act(() => void vi.advanceTimersByTime(31 * 60_000))
  expect(screen.queryByRole('button', { name: /^Tonight/ })).toBeNull()
  expect(pressed(/^Tomorrow morning/)).toBe('true')

  act(() => void vi.advanceTimersByTime(5 * 3_600_000))
  expect(pressed(/^Tomorrow morning/)).toBe('false')
  expect(fields()).toBe('2026-12-17 08:00')
})

test('keeps the time of a reminder being edited until a button is tapped', () => {
  const dueAt = new Date(2030, 0, 31, 18, 30).toISOString()
  open({ id: '7', title: 'Bins', dueAt, repeat: 'Monthly', assigneeIds: ['me'] })
  expect(fields()).toBe('2030-01-31 18:30')

  fireEvent.click(button(/^Tomorrow morning/))
  expect(fields()).toBe('2026-12-17 08:00')
  expect(pressed(/^Monthly/)).toBe('true')
  expect(pressed(/^Me$/)).toBe('true')
})
