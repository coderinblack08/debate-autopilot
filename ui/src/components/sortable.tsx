import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type PointerEvent,
  type ReactElement,
  type ReactNode
} from 'react'
import { clampDelta, dropOffset, shiftFor, targetIndex, type Slot } from './sortable-math'

/** Pointer travel before a press becomes a drag, so clicks and double-clicks still work. */
const THRESHOLD = 4
/** How long a neighbor takes to slide aside, and the dropped item to settle into its slot. */
const SLIDE_MS = 120
const SETTLE_MS = 100
const EASE = 'cubic-bezier(0.2, 0, 0, 1)'
/** Holding the pointer this close to the scroller's edge scrolls it, up to MAX_SCROLL px a frame. */
const EDGE = 32
const MAX_SCROLL = 10

/**
 * Show the grabbing hand everywhere while a drag is in progress, and stop text selection.
 * theme.css forces both on every element, since buttons, tabs and cells set cursors of their own.
 */
const setGrabbing = (on: boolean) => {
  document.documentElement.toggleAttribute('data-grabbing', on)
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const translate = (horizontal: boolean, d: number) => (d ? `translate${horizontal ? 'X' : 'Y'}(${d}px)` : '')

/** The nearest ancestor that scrolls along the axis, which is what auto-scroll moves. */
function scrollParent(el: HTMLElement, horizontal: boolean): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p)[horizontal ? 'overflowX' : 'overflowY']
    if (overflow === 'auto' || overflow === 'scroll') return p
  }
  return null
}

/** Slides a released item from `offset` back to its slot, then drops its dragging look. */
function settleInto(el: HTMLElement, horizontal: boolean, offset: number) {
  const done = () => {
    el.removeAttribute('data-dragging')
    el.style.transition = ''
    el.style.transform = ''
  }
  if (!offset || reducedMotion()) return done()
  el.style.transition = 'none'
  el.style.transform = translate(horizontal, offset)
  el.getBoundingClientRect() // commit the start position so the change below animates
  el.style.transition = `transform ${SETTLE_MS}ms ${EASE}`
  el.style.transform = ''
  setTimeout(done, SETTLE_MS)
}

interface Sortable {
  register: (id: string, el: HTMLElement | null) => void
  start: (id: string, e: PointerEvent) => void
}

const SortableContext = createContext<Sortable | null>(null)

/**
 * Makes the items inside it (TabStripItem / SidebarItem with a `sortId`) reorderable by drag,
 * the way a browser's tab strip works. It renders no DOM in the list. A drag starts after 4px
 * of movement, so clicks and double-clicks still work. The dragged item stays in the list and
 * follows the pointer exactly along the list's axis, a neighbor slides aside as soon as the
 * dragged item covers half of it, and on drop the item settles into the open slot. Holding it
 * at the list's edge scrolls the list, and Escape cancels. With "reduce motion" on, the same
 * things happen without the sliding.
 *
 * Positions are written straight to the items' styles during the drag, so the pointer never
 * waits on a React render; the list re-renders once, when `onReorder` changes the order.
 */
export function SortableList({
  items,
  axis,
  onReorder,
  children
}: {
  /** The items' `sortId`s, in their current order. */
  items: string[]
  axis: 'x' | 'y'
  /** Called once on drop with the dragged item's old and new index. */
  onReorder: (from: number, to: number) => void
  children: ReactNode
}) {
  const els = useRef(new Map<string, HTMLElement>())
  const latest = useRef({ items, axis, onReorder })
  latest.current = { items, axis, onReorder }
  // Set by a drop that reorders: the dropped item's offset from its new slot.
  const settle = useRef<{ id: string; offset: number; horizontal: boolean } | null>(null)

  // Once the drop's re-render has put the items in their new order, the neighbors' shifts are
  // exactly their new positions, so they're cleared without animating, and the dropped item
  // slides the rest of the way from where the pointer let go of it.
  useLayoutEffect(() => {
    const s = settle.current
    if (!s) return
    settle.current = null
    for (const el of els.current.values()) {
      el.style.transition = 'none'
      el.style.transform = ''
    }
    const el = els.current.get(s.id)
    if (el) settleInto(el, s.horizontal, s.offset)
  })

  const ctx = useMemo<Sortable>(
    () => ({
      register: (id, el) => {
        if (el) els.current.set(id, el)
        else els.current.delete(id)
      },
      start: (id, e) => {
        if (e.button !== 0) return
        const from = latest.current.items.indexOf(id)
        const el = els.current.get(id)
        if (from < 0 || !el) return
        const horizontal = latest.current.axis === 'x'
        const coord = (ev: { clientX: number; clientY: number }) => (horizontal ? ev.clientX : ev.clientY)
        const pointerId = e.pointerId
        const p0 = coord(e)
        let pointer = p0
        let active = false
        let nodes: HTMLElement[] = []
        let slots: Slot[] = []
        let scroller: HTMLElement | null = null
        let scroll0 = 0
        let to = from
        let delta = 0
        let frame = 0

        const scrollPos = () => (scroller ? (horizontal ? scroller.scrollLeft : scroller.scrollTop) : 0)

        // Puts the dragged item under the pointer and slides neighbors to open its target slot.
        const apply = () => {
          delta = clampDelta(slots, from, pointer - p0 + scrollPos() - scroll0)
          el.style.transform = translate(horizontal, delta)
          const next = targetIndex(slots, from, delta)
          if (next === to) return
          to = next
          nodes.forEach((n, i) => {
            if (n !== el) n.style.transform = translate(horizontal, shiftFor(slots, from, to, i))
          })
        }

        // Scrolls the list while the pointer is held at its edge, faster the closer it gets.
        const tick = () => {
          if (scroller) {
            const r = scroller.getBoundingClientRect()
            const lo = horizontal ? r.left : r.top
            const hi = horizontal ? r.right : r.bottom
            const v =
              pointer < lo + EDGE
                ? -MAX_SCROLL * Math.min(1, (lo + EDGE - pointer) / EDGE)
                : pointer > hi - EDGE
                  ? MAX_SCROLL * Math.min(1, (pointer - hi + EDGE) / EDGE)
                  : 0
            if (v) {
              if (horizontal) scroller.scrollLeft += v
              else scroller.scrollTop += v
              apply()
            }
          }
          frame = requestAnimationFrame(tick)
        }

        const begin = () => {
          active = true
          nodes = latest.current.items.map((i) => els.current.get(i)).filter((n): n is HTMLElement => !!n)
          scroller = scrollParent(el, horizontal)
          scroll0 = scrollPos()
          slots = nodes.map((n) => {
            const r = n.getBoundingClientRect()
            return horizontal ? { start: r.left + scroll0, size: r.width } : { start: r.top + scroll0, size: r.height }
          })
          el.setAttribute('data-dragging', '')
          el.style.transition = 'none'
          const slide = reducedMotion() ? 'none' : `transform ${SLIDE_MS}ms ${EASE}`
          for (const n of nodes) if (n !== el) n.style.transition = slide
          try {
            el.setPointerCapture(pointerId)
          } catch {
            // The pointer may already be gone; the window listeners still end the drag.
          }
          window.getSelection()?.removeAllRanges()
          setGrabbing(true)
          frame = requestAnimationFrame(tick)
        }

        const finish = (commit: boolean) => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          window.removeEventListener('pointercancel', onCancel)
          window.removeEventListener('keydown', onKey, true)
          if (!active) return
          cancelAnimationFrame(frame)
          setGrabbing(false)
          // The release would otherwise click the item and open the flow you just moved.
          const swallow = (ev: MouseEvent) => {
            ev.stopPropagation()
            ev.preventDefault()
          }
          window.addEventListener('click', swallow, { capture: true, once: true })
          setTimeout(() => window.removeEventListener('click', swallow, true), 0)

          if (commit && to !== from) {
            settle.current = { id, horizontal, offset: delta - dropOffset(slots, from, to) }
            latest.current.onReorder(from, to)
          } else {
            for (const n of nodes) if (n !== el) n.style.transform = ''
            settleInto(el, horizontal, delta)
          }
        }

        const onMove = (ev: globalThis.PointerEvent) => {
          if (ev.pointerId !== pointerId) return
          pointer = coord(ev)
          if (!active) {
            if (Math.abs(pointer - p0) < THRESHOLD) return
            begin()
          }
          apply()
        }
        const onUp = (ev: globalThis.PointerEvent) => {
          if (ev.pointerId === pointerId) finish(true)
        }
        const onCancel = (ev: globalThis.PointerEvent) => {
          if (ev.pointerId === pointerId) finish(false)
        }
        const onKey = (ev: KeyboardEvent) => {
          if (ev.key !== 'Escape' || !active) return
          ev.preventDefault()
          ev.stopPropagation()
          finish(false)
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
        window.addEventListener('pointercancel', onCancel)
        window.addEventListener('keydown', onKey, true)
      }
    }),
    []
  )

  return <SortableContext value={ctx}>{children}</SortableContext>
}

/** Props a sortable item spreads onto its root element. */
export interface SortableItemProps {
  ref: (el: HTMLElement | null) => void
  onPointerDown?: (e: PointerEvent) => void
}

/** Wires one item into the enclosing SortableList and hands its props to `children`. */
export function SortableItem({
  id,
  disabled,
  children
}: {
  id: string
  disabled?: boolean
  children: (props: SortableItemProps) => ReactElement
}) {
  const ctx = useContext(SortableContext)
  const ref = useCallback((el: HTMLElement | null) => ctx?.register(id, el), [ctx, id])
  return children({ ref, onPointerDown: disabled || !ctx ? undefined : (e) => ctx.start(id, e) })
}
