import { describe, expect, it } from 'vitest'
import {
  clampNoteRect,
  DEFAULT_BOTTOM_INSET,
  DEFAULT_NOTE_HEIGHT,
  DEFAULT_NOTE_WIDTH,
  DEFAULT_RIGHT_INSET,
  defaultNoteRect,
  EDGE_INSET,
  isNoteRect,
  MIN_NOTE_HEIGHT,
  MIN_NOTE_WIDTH,
  moveNoteRect,
  resizeNoteRect
} from './floating-note-math'

const vp = { width: 1200, height: 800 }

describe('defaultNoteRect', () => {
  it('places the note in the bottom-right corner above the statusbar', () => {
    expect(defaultNoteRect(vp)).toEqual({
      x: 1200 - DEFAULT_NOTE_WIDTH - DEFAULT_RIGHT_INSET,
      y: 800 - DEFAULT_NOTE_HEIGHT - DEFAULT_BOTTOM_INSET,
      width: DEFAULT_NOTE_WIDTH,
      height: DEFAULT_NOTE_HEIGHT
    })
  })

  it('clamps inside a tiny viewport without dropping below minimum size', () => {
    const rect = defaultNoteRect({ width: 240, height: 180 })
    expect(rect.x).toBe(EDGE_INSET)
    expect(rect.y).toBe(EDGE_INSET)
    expect(rect.width).toBe(240 - EDGE_INSET * 2)
    expect(rect.height).toBe(180 - EDGE_INSET * 2)
  })
})

describe('clampNoteRect', () => {
  it('enforces minimum and maximum dimensions and stays within insets', () => {
    expect(clampNoteRect({ x: -100, y: -50, width: 50, height: 40 }, vp)).toEqual({
      x: EDGE_INSET,
      y: EDGE_INSET,
      width: MIN_NOTE_WIDTH,
      height: MIN_NOTE_HEIGHT
    })
    expect(clampNoteRect({ x: 2000, y: 2000, width: 400, height: 300 }, vp)).toEqual({
      x: vp.width - 400 - EDGE_INSET,
      y: vp.height - 300 - EDGE_INSET,
      width: 400,
      height: 300
    })
  })
})

describe('moveNoteRect', () => {
  const start = { x: 400, y: 300, width: 320, height: 260 }

  it('moves by the drag delta', () => {
    expect(moveNoteRect(start, 45, -30, vp)).toEqual({ x: 445, y: 270, width: 320, height: 260 })
  })

  it('stops at the viewport edges', () => {
    expect(moveNoteRect(start, -999, -999, vp)).toEqual({ x: EDGE_INSET, y: EDGE_INSET, width: 320, height: 260 })
    expect(moveNoteRect(start, 999, 999, vp)).toEqual({
      x: vp.width - 320 - EDGE_INSET,
      y: vp.height - 260 - EDGE_INSET,
      width: 320,
      height: 260
    })
  })
})

describe('resizeNoteRect', () => {
  const start = { x: 400, y: 300, width: 320, height: 260 }

  it('grows from the bottom-right corner', () => {
    expect(resizeNoteRect(start, 'se', 80, 60, vp)).toEqual({ x: 400, y: 300, width: 400, height: 320 })
  })

  it('anchors the right and bottom edges when shrinking from the top-left corner past minimum', () => {
    const next = resizeNoteRect(start, 'nw', 500, 500, vp)
    expect(next.width).toBe(MIN_NOTE_WIDTH)
    expect(next.height).toBe(MIN_NOTE_HEIGHT)
    expect(next.x + next.width).toBe(start.x + start.width)
    expect(next.y + next.height).toBe(start.y + start.height)
  })

  it('clamps west and north growth to the viewport inset', () => {
    const next = resizeNoteRect(start, 'nw', -1000, -1000, vp)
    expect(next.x).toBe(EDGE_INSET)
    expect(next.y).toBe(EDGE_INSET)
    expect(next.x + next.width).toBe(start.x + start.width)
    expect(next.y + next.height).toBe(start.y + start.height)
  })

  it('clamps east and south growth to the viewport inset', () => {
    const next = resizeNoteRect(start, 'se', 2000, 2000, vp)
    expect(next.x).toBe(start.x)
    expect(next.y).toBe(start.y)
    expect(next.x + next.width).toBe(vp.width - EDGE_INSET)
    expect(next.y + next.height).toBe(vp.height - EDGE_INSET)
  })
})

describe('isNoteRect', () => {
  it('accepts valid finite rects and rejects malformed values', () => {
    expect(isNoteRect({ x: 10, y: 20, width: 300, height: 250 })).toBe(true)
    expect(isNoteRect(null)).toBe(false)
    expect(isNoteRect({ x: 10, y: NaN, width: 300, height: 250 })).toBe(false)
    expect(isNoteRect({ x: 10, y: 20 })).toBe(false)
  })
})
