// Movement is drawn over changes the app has already made, so nothing waits for it.
// Times live in index.css, where Reduce Motion sets them to 0.

export type Time = '--quick' | '--normal' | '--slow'

/** Milliseconds, or 0 when nothing should move: Reduce Motion is on, or the browser is too old. */
export function time(name: Time) {
  if (typeof Element.prototype.animate !== 'function') return 0
  const value = getComputedStyle(document.documentElement).getPropertyValue(name)
  return (parseFloat(value) || 0) * (/\dms/.test(value) ? 1 : 1000)
}

/** Plays once and leaves nothing behind. Returns undefined when nothing should move. */
export function play(el: HTMLElement, frames: Keyframe[], length: Time, done?: () => void) {
  const duration = time(length)
  if (!duration) {
    done?.()
    return
  }
  const easing = getComputedStyle(document.documentElement).getPropertyValue('--ease').trim() || 'ease-out'
  const animation = el.animate(frames, { duration, easing })
  if (done) animation.onfinish = done
  return animation
}

/** Plays something out, then takes it off the page. */
export function leave(el: HTMLElement, frames: Keyframe[], length: Time) {
  const animation = play(el, frames, length, () => el.remove())
  // It must never stay in the way, even if the browser does not say it has finished.
  animation?.effect?.updateTiming({ fill: 'forwards' })
  setTimeout(() => el.remove(), time(length) + 1000)
}

/** Fixes something at a spot, whatever its own styles say. */
export function pin(el: HTMLElement, box: DOMRect, from = { left: 0, top: 0 }) {
  Object.assign(el.style, {
    left: `${box.left - from.left}px`,
    top: `${box.top - from.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    right: 'auto',
    bottom: 'auto',
    margin: '0',
    maxWidth: 'none',
    maxHeight: 'none',
  })
}

/**
 * CSS animations start again when an element is put back on the page. Call this
 * while it is still there, and the result afterwards, to carry on where they were.
 */
export function rememberAnimations(el: HTMLElement) {
  const running = () =>
    typeof CSSAnimation === 'undefined' || !el.getAnimations
      ? []
      : el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation)
  const times = running().map((a) => a.currentTime)
  return () => running().forEach((a, i) => (a.currentTime = times[i] ?? a.currentTime))
}
