import { expect, test } from 'vitest'
import { dateField, quickTimes, timeField } from './when'

const offered = (now: Date) =>
  Object.fromEntries(quickTimes(now).map(({ label, at }) => [label, `${dateField(at)} ${timeField(at)}`]))

test('offers an hour from now, tonight and tomorrow morning', () => {
  expect(offered(new Date(2026, 11, 16, 14, 7, 45))).toEqual({
    'In 1 hour': '2026-12-16 15:07',
    Tonight: '2026-12-16 19:00',
    'Tomorrow morning': '2026-12-17 08:00',
  })
})

test('stops offering tonight at 19:00', () => {
  expect(offered(new Date(2026, 11, 16, 18, 59, 59))).toHaveProperty('Tonight', '2026-12-16 19:00')
  expect(offered(new Date(2026, 11, 16, 19, 0))).not.toHaveProperty('Tonight')
})

test('crosses midnight late in the evening', () => {
  expect(offered(new Date(2026, 11, 16, 23, 30))).toEqual({
    'In 1 hour': '2026-12-17 00:30',
    'Tomorrow morning': '2026-12-17 08:00',
  })
})

test('offers this morning as well after midnight, until 08:00', () => {
  expect(offered(new Date(2026, 11, 17, 0, 5))).toEqual({
    'In 1 hour': '2026-12-17 01:05',
    'This morning': '2026-12-17 08:00',
    Tonight: '2026-12-17 19:00',
    'Tomorrow morning': '2026-12-18 08:00',
  })
  expect(offered(new Date(2026, 11, 17, 8, 0))).not.toHaveProperty('This morning')
})

test('crosses the end of a month, a leap February and a year', () => {
  expect(offered(new Date(2026, 3, 30, 12, 0))['Tomorrow morning']).toBe('2026-05-01 08:00')
  expect(offered(new Date(2028, 1, 28, 12, 0))['Tomorrow morning']).toBe('2028-02-29 08:00')
  expect(offered(new Date(2026, 11, 31, 23, 15))).toEqual({
    'In 1 hour': '2027-01-01 00:15',
    'Tomorrow morning': '2027-01-01 08:00',
  })
})
