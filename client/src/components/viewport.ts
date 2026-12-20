import { useCallback, useEffect } from 'react'

const root = () => document.documentElement

/**
 * An iPhone keyboard covers the page without resizing it, so anything fixed to
 * the bottom would be hidden. This records how much is covered, for the CSS.
 */
export function useKeyboardInset() {
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const update = () => {
      const covered = root().clientHeight - view.height - view.offsetTop
      // Small differences are browser toolbars; pinch zoom is not a keyboard either.
      const open = covered > 120 && view.scale < 1.05
      root().classList.toggle('keyboard', open)
      root().style.setProperty('--keyboard', `${open ? covered : 0}px`)
      root().style.setProperty('--visible', `${view.height}px`)
    }
    update()
    view.addEventListener('resize', update)
    view.addEventListener('scroll', update)
    return () => {
      view.removeEventListener('resize', update)
      view.removeEventListener('scroll', update)
    }
  }, [])
}

/** Keeps `--dock` at the add bar's height, so the list and toast stay clear of it. */
export function useDockHeight() {
  return useCallback((dock: HTMLElement | null) => {
    if (!dock || !window.ResizeObserver) return
    const watch = new ResizeObserver(() => root().style.setProperty('--dock', `${dock.offsetHeight}px`))
    watch.observe(dock)
    return () => {
      watch.disconnect()
      root().style.removeProperty('--dock')
    }
  }, [])
}
