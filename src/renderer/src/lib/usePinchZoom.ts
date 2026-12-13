import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { clampZoom, MAX_ZOOM, MIN_ZOOM } from '@autopilot/ui'

/**
 * Pinch (and Ctrl+scroll) over a scroll container zooms its content, keeping the point
 * under the pointer still. A trackpad pinch arrives as wheel events with ctrlKey set.
 * The content must be scaled with CSS `zoom` from the container's top-left corner.
 */
export function usePinchZoom(
  scroller: RefObject<HTMLElement | null>,
  zoom: number,
  onZoom: (zoom: number) => void
) {
  const latest = useRef({ zoom, onZoom })
  latest.current.onZoom = onZoom
  // Unrounded zoom, so slow pinches (fractions of a percent per event) still add up.
  const raw = useRef(zoom)
  // Content point (unzoomed px) to keep under the pointer (px from the container's corner).
  const anchor = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null)

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const { zoom } = latest.current
      if (Math.abs(raw.current - zoom) >= 0.01) raw.current = zoom // changed elsewhere, e.g. ⌘0
      // A mouse wheel notch is ~100px; cap it so one notch is about 10%.
      const delta = Math.max(-10, Math.min(10, e.deltaY))
      raw.current = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, raw.current * Math.exp(-delta * 0.01)))
      const next = clampZoom(raw.current)
      if (next === zoom) return
      const rect = el.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      // Events can outrun renders; keep the first anchor until the scroll catches up.
      const a = anchor.current
      anchor.current = a
        ? { ...a, x, y }
        : { x, y, cx: (el.scrollLeft + x) / zoom, cy: (el.scrollTop + y) / zoom }
      latest.current.zoom = next
      latest.current.onZoom(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  useLayoutEffect(() => {
    latest.current.zoom = zoom
    const a = anchor.current
    const el = scroller.current
    anchor.current = null
    if (!a || !el) return
    el.scrollLeft = a.cx * zoom - a.x
    el.scrollTop = a.cy * zoom - a.y
  }, [zoom])
}
