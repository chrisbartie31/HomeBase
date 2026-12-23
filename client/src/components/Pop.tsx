import { Component, createRef, type ReactNode } from 'react'
import { leave, pin, play, time } from './motion'

const away = { opacity: 0, transform: 'translateY(0.75rem)' }
const home = { opacity: 1, transform: 'none' }

/** Slides a single element in when it appears, and out when it goes. */
export class Pop extends Component<{ children: ReactNode }> {
  private box = createRef<HTMLDivElement>()
  private last = createRef<HTMLDivElement>()

  private get shown() {
    const el = this.box.current?.firstElementChild
    return el instanceof HTMLElement ? el : null
  }

  componentDidMount() {
    if (this.shown) play(this.shown, [away, home], '--normal')
  }

  getSnapshotBeforeUpdate() {
    const old = this.shown
    return old && time('--quick') ? { old, box: old.getBoundingClientRect() } : { old }
  }

  componentDidUpdate(_props: unknown, _state: unknown, was: { old: HTMLElement | null; box?: DOMRect }) {
    const { old, box } = was
    const now = this.shown
    if (now === old) return
    if (now) play(now, [away, home], '--normal')
    if (!old || !box) return
    pin(old, box)
    old.style.position = 'fixed'
    this.last.current!.replaceChildren(old)
    leave(old, [home, away], '--quick')
  }

  render() {
    return (
      <>
        {/* First, so whatever comes next is drawn over the one that is leaving. */}
        <div className="popped" ref={this.last} aria-hidden="true" inert />
        <div className="pop" ref={this.box}>
          {this.props.children}
        </div>
      </>
    )
  }
}
