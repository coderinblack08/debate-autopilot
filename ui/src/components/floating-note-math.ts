/** Position and size of a floating note in pixels, relative to its bounding container. */
export interface NoteRect {
  x: number
  y: number
  width: number
  height: number
}

export interface Viewport {
  width: number
  height: number
}

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export const DEFAULT_NOTE_WIDTH = 260
export const DEFAULT_NOTE_HEIGHT = 200
export const MIN_NOTE_WIDTH = 220
export const MIN_NOTE_HEIGHT = 160
/** Minimum inset from every edge of the window so the note stays reachable. */
export const EDGE_INSET = 8
/** Bottom inset for the default spot: clears the 28px statusbar with breathing room. */
export const DEFAULT_BOTTOM_INSET = 40
export const DEFAULT_RIGHT_INSET = 16

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi)

/** Validates a persisted rect (e.g. from localStorage) before trusting its numbers. */
export function isNoteRect(v: unknown): v is NoteRect {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const r = v as Record<string, unknown>
  return (
    typeof r.x === 'number' &&
    Number.isFinite(r.x) &&
    typeof r.y === 'number' &&
    Number.isFinite(r.y) &&
    typeof r.width === 'number' &&
    Number.isFinite(r.width) &&
    typeof r.height === 'number' &&
    Number.isFinite(r.height)
  )
}

/** Keeps a note's size within minimum and viewport limits, and its frame on screen. */
export function clampNoteRect(rect: NoteRect, viewport: Viewport): NoteRect {
  const maxW = Math.max(MIN_NOTE_WIDTH, viewport.width - EDGE_INSET * 2)
  const maxH = Math.max(MIN_NOTE_HEIGHT, viewport.height - EDGE_INSET * 2)
  const width = Math.round(clamp(rect.width, MIN_NOTE_WIDTH, maxW))
  const height = Math.round(clamp(rect.height, MIN_NOTE_HEIGHT, maxH))
  const maxX = Math.max(EDGE_INSET, viewport.width - width - EDGE_INSET)
  const maxY = Math.max(EDGE_INSET, viewport.height - height - EDGE_INSET)
  return {
    x: Math.round(clamp(rect.x, EDGE_INSET, maxX)),
    y: Math.round(clamp(rect.y, EDGE_INSET, maxY)),
    width,
    height
  }
}

/** Default placement: tucked in the bottom-right corner above the statusbar. */
export function defaultNoteRect(viewport: Viewport): NoteRect {
  return clampNoteRect(
    {
      x: viewport.width - DEFAULT_NOTE_WIDTH - DEFAULT_RIGHT_INSET,
      y: viewport.height - DEFAULT_NOTE_HEIGHT - DEFAULT_BOTTOM_INSET,
      width: DEFAULT_NOTE_WIDTH,
      height: DEFAULT_NOTE_HEIGHT
    },
    viewport
  )
}

/** Moves a note by (dx, dy) while keeping it inside the viewport. */
export function moveNoteRect(start: NoteRect, dx: number, dy: number, viewport: Viewport): NoteRect {
  return clampNoteRect({ ...start, x: start.x + dx, y: start.y + dy }, viewport)
}

/**
 * Resizes a note from one of its 8 edges/corners. Anchors the opposite edge so hitting
 * the minimum size never shoves the note across the screen.
 */
export function resizeNoteRect(
  start: NoteRect,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  viewport: Viewport
): NoteRect {
  let left = start.x
  let top = start.y
  let right = start.x + start.width
  let bottom = start.y + start.height

  if (edge.includes('e')) {
    right = clamp(right + dx, left + MIN_NOTE_WIDTH, Math.max(left + MIN_NOTE_WIDTH, viewport.width - EDGE_INSET))
  }
  if (edge.includes('w')) {
    left = clamp(left + dx, EDGE_INSET, Math.max(EDGE_INSET, right - MIN_NOTE_WIDTH))
  }
  if (edge.includes('s')) {
    bottom = clamp(bottom + dy, top + MIN_NOTE_HEIGHT, Math.max(top + MIN_NOTE_HEIGHT, viewport.height - EDGE_INSET))
  }
  if (edge.includes('n')) {
    top = clamp(top + dy, EDGE_INSET, Math.max(EDGE_INSET, bottom - MIN_NOTE_HEIGHT))
  }

  return clampNoteRect({ x: left, y: top, width: right - left, height: bottom - top }, viewport)
}
