import { Component, createRef, type ReactNode } from 'react'
import { leave, pin, play, time } from './motion'

type Place = { el: HTMLElement; box: DOMRect }
type Props = {
  /** Changes whenever something in the list should move. Checked first, so typing stays cheap. */
  of: string
  /** Goes up when the list comes from a better source. That swap fades as a whole, not row by row. */
  stage: number
  children: ReactNode
}

const isSheet = (key: string) => key.startsWith('sheet')
const onScreen = ({ top, bottom }: DOMRect) => bottom > 0 && top < window.innerHeight

function places(root: HTMLElement) {
  const found = new Map<string, Place>()
  root.querySelectorAll<HTMLElement>('[data-motion]').forEach((el) => {
    found.set(el.dataset.motion!, { el, box: el.getBoundingClientRect() })
  })
  return found
}

/**
 * Glides everything marked `data-motion` from where it was to where it now is.
 * New ones slide in, and ones that are gone fold away. The page itself has
 * already changed, so taps always land on what is really there.
 */
export class MotionList extends Component<Props> {
  private content = createRef<HTMLDivElement>()
  private ghosts = createRef<HTMLDivElement>()
  private moving = new Map<HTMLElement, Animation>()

  getSnapshotBeforeUpdate(before: Props) {
    const content = this.content.current
    if (!content || before.of === this.props.of || !time('--normal')) return null
    if (before.stage !== this.props.stage) return content.cloneNode(true) as HTMLElement
    // Read mid-glide this is where things look to be, so a second change carries on from there.
    return places(content)
  }

  componentDidUpdate(_props: Props, _state: unknown, was: HTMLElement | Map<string, Place> | null) {
    if (!was) return
    this.moving.forEach((animation) => animation.cancel())
    this.moving.clear()
    if (was instanceof HTMLElement) this.swap(was)
    else this.glide(was)
  }

  private swap(old: HTMLElement) {
    this.ghosts.current!.replaceChildren(old)
    leave(old, [{ opacity: 1 }, { opacity: 0 }], '--normal')
    play(this.content.current!, [{ opacity: 0 }, { opacity: 1 }], '--normal')
  }

  private glide(was: Map<string, Place>) {
    const now = places(this.content.current!)

    now.forEach(({ el, box }, key) => {
      const old = was.get(key)
      if (!old) {
        if (!onScreen(box)) return
        play(el, [{ opacity: 0 }, { opacity: 1 }], '--normal')
        if (!isSheet(key)) this.move(el, [{ transform: 'translateY(-0.75rem)' }, { transform: 'none' }])
        return
      }
      const x = old.box.left - box.left
      const y = old.box.top - box.top
      const grew = isSheet(key) && old.box.height !== box.height
      // Drawn afresh in the other group: it was ticked or unticked.
      const crossed = old.el !== el && !isSheet(key)
      if ((!x && !y && !grew && !crossed) || (!onScreen(old.box) && !onScreen(box))) {
        delete el.dataset.crossing
        return
      }
      if (crossed) el.dataset.crossing = ''
      const from = { transform: `translate(${x}px, ${y}px)` }
      const to = { transform: 'none' }
      this.move(
        el,
        // An empty box behind the rows, so a changing height moves nothing else.
        grew ? [{ ...from, height: `${old.box.height}px` }, { ...to, height: `${box.height}px` }] : [from, to],
      )
    })

    this.fold([...was].filter(([key, { box }]) => !now.has(key) && onScreen(box)))
  }

  private move(el: HTMLElement, frames: Keyframe[]) {
    const animation = play(el, frames, '--normal', () => {
      delete el.dataset.crossing
      this.moving.delete(el)
    })
    if (animation) this.moving.set(el, animation)
  }

  /** Neighbours that leave together close up as one, towards their shared top edge. */
  private fold(gone: [string, Place][]) {
    const layer = this.ghosts.current!
    const origin = layer.getBoundingClientRect()
    let top = 0
    let bottom = -Infinity
    gone
      .sort(([, a], [, b]) => a.box.top - b.box.top)
      .forEach(([, { el, box }]) => {
        if (box.top > bottom + 24) top = box.top
        bottom = Math.max(bottom, box.bottom)
        pin(el, box, origin)
        el.style.transformOrigin = `0 ${top - box.top}px`
        layer.append(el)
        leave(
          el,
          [
            { transform: 'none', opacity: 1 },
            { opacity: 0, offset: 0.7 },
            { transform: 'scaleY(0)', opacity: 0 },
          ],
          '--normal',
        )
      })
  }

  render() {
    return (
      <div className="motion-list">
        <div ref={this.content}>{this.props.children}</div>
        <div className="ghosts" ref={this.ghosts} aria-hidden="true" inert />
      </div>
    )
  }
}

/** A card of rows. Its background is separate, so it can grow and shrink without redrawing the rows. */
export function Card({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="sheeted">
      <div className="sheet" data-motion={`sheet-${name}`} />
      <ul>{children}</ul>
    </div>
  )
}
