import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commitAllNow, isRemoving, removeWithUndo, UNDO_MS, undoRemoval } from './undo'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  commitAllNow()
  vi.useRealTimers()
})

it('deletes only after the undo time runs out', async () => {
  const commit = vi.fn().mockResolvedValue(undefined)
  removeWithUndo('a', 'Milk', commit)
  vi.advanceTimersByTime(UNDO_MS - 1)
  expect(commit).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(commit).toHaveBeenCalledOnce()
})

it('never deletes when undone', () => {
  const commit = vi.fn().mockResolvedValue(undefined)
  removeWithUndo('b', 'Eggs', commit)
  undoRemoval(0 + 1)
  vi.advanceTimersByTime(UNDO_MS * 2)
  expect(commit).not.toHaveBeenCalled()
})

it('removes several items as one', () => {
  const commit = vi.fn().mockResolvedValue(undefined)
  removeWithUndo(['c', 'd'], '2 items', commit)
  expect([isRemoving('c'), isRemoving('d'), isRemoving('e')]).toEqual([true, true, false])
  vi.advanceTimersByTime(UNDO_MS)
  expect(commit).toHaveBeenCalledOnce()
})
