import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Card, MotionList } from './MotionList'

const played: { el: Element; animation: { onfinish?: () => void } }[] = []

// jsdom cannot animate, so this only records what was asked for.
beforeEach(() => {
  played.length = 0
  Element.prototype.animate = function (this: Element) {
    const animation: { cancel: () => void; onfinish?: () => void } = { cancel: () => {} }
    played.push({ el: this, animation })
    return animation as unknown as Animation
  }
  document.documentElement.style.setProperty('--normal', '260ms')
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(Element.prototype, 'animate')
  document.documentElement.removeAttribute('style')
  vi.useRealTimers()
})

const list = (names: string[], stage = 2) => (
  <MotionList of={names.join()} stage={stage}>
    <Card name="test">
      {names.map((name) => (
        <li key={name} data-motion={name}>
          {name}
        </li>
      ))}
    </Card>
  </MotionList>
)

test('a removed row is hidden from screen readers and taps while it folds, then goes', () => {
  // jsdom has no layout; give everything a place on screen.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 60, left: 0, width: 300, height: 50 } as DOMRect)
  const { rerender } = render(list(['Milk', 'Bread']))
  rerender(list(['Bread']))

  expect(screen.queryAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByText('Milk').closest('[inert][aria-hidden]')).toBeTruthy()
  act(() => played.find((p) => p.el.textContent === 'Milk')!.animation.onfinish!())
  expect(screen.queryByText('Milk')).toBeNull()
  vi.restoreAllMocks()
})

test('the first load fades in as a whole, and is cleaned up even if the browser never says it finished', () => {
  vi.useFakeTimers()
  const { rerender } = render(list(['old'], 0))
  rerender(list(['Milk', 'Bread']))

  expect(played.some((p) => p.el.matches('[data-motion]'))).toBe(false)
  expect(screen.getByText('old')).toBeTruthy()
  vi.runAllTimers()
  expect(screen.queryByText('old')).toBeNull()
})

test('nothing moves with Reduce Motion on', () => {
  document.documentElement.style.setProperty('--normal', '0ms')
  const { rerender } = render(list(['Milk', 'Bread']))
  rerender(list(['Bread']))

  expect(played).toEqual([])
  expect(screen.queryByText('Milk')).toBeNull()
})
