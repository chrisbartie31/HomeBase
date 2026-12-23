import { Component, createRef, type ReactNode } from 'react'
import { leave, pin, play, rememberAnimations, time } from './motion'

type Props = {
  screen: string
  /** This screen slides up over the last one, and down again when it closes. */
  rises?: boolean
  /** This screen has no tab bar. */
  whole?: boolean
  children: ReactNode
}

/**
 * Shows one screen at a time. The new one is there at once; the old one is only
 * a picture on top, fading out, so there is never an empty moment between them.
 */
export class MotionScreen extends Component<Props> {
  private box = createRef<HTMLDivElement>()
  private last = createRef<HTMLDivElement>()
  /** How far down each screen was scrolled. */
  private scrolled = new Map<string, number>()

  getSnapshotBeforeUpdate(before: Props) {
    const old = this.box.current?.firstElementChild
    if (before.screen === this.props.screen || !(old instanceof HTMLElement)) return null
    const scroll = window.scrollY
    this.scrolled.set(before.screen, scroll)
    const place = time('--normal') ? { rect: this.box.current!.getBoundingClientRect(), resume: rememberAnimations(old) } : null
    return { old, scroll, place }
  }

  componentDidUpdate(before: Props, _state: unknown, was: ReturnType<MotionScreen['getSnapshotBeforeUpdate']>) {
    if (!was) return
    const { rises, screen } = this.props
    const scroll = rises ? 0 : (this.scrolled.get(screen) ?? 0)
    if (scroll !== was.scroll) window.scrollTo(0, scroll)
    if (!was.place || was.old.isConnected) return

    const { rect, resume } = was.place
    const layer = document.createElement('div')
    layer.className = rises ? 'leaving under' : before.whole ? 'leaving whole' : 'leaving'
    const page = document.createElement('div')
    pin(page, rect)
    page.append(was.old)
    layer.append(page)
    // Only the latest, however fast someone taps.
    this.last.current!.replaceChildren(layer)
    resume()

    const away = { transform: `translateY(${window.innerHeight}px)` }
    const home = { transform: 'none' }
    if (rises) {
      play(this.box.current!, [away, home], '--slow')
      leave(layer, [home, home], '--slow')
    } else if (before.rises) leave(layer, [home, away], '--slow')
    else leave(layer, [{ opacity: 1 }, { opacity: 0 }], '--quick')
  }

  render() {
    return (
      <>
        <div className={this.props.rises ? 'rises' : undefined} ref={this.box}>
          {this.props.children}
        </div>
        <div ref={this.last} aria-hidden="true" inert />
      </>
    )
  }
}
