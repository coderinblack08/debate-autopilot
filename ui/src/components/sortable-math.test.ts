import { describe, expect, it } from 'vitest'
import { clampDelta, dropOffset, gapAround, shiftFor, targetIndex, type Slot } from './sortable-math'

// Three tabs of different widths with a 12px gap: [0, 50) [62, 162) [174, 214)
const slots: Slot[] = [
  { start: 0, size: 50 },
  { start: 62, size: 100 },
  { start: 174, size: 40 }
]

describe('targetIndex', () => {
  it('stays put until the leading edge crosses the next item’s center', () => {
    // Item 0's right edge is at 50; item 1's center is at 112.
    expect(targetIndex(slots, 0, 61)).toBe(0)
    expect(targetIndex(slots, 0, 63)).toBe(1)
  })

  it('passes several items in one move', () => {
    // Item 2's center is at 194, so item 0's right edge must pass it: delta > 144.
    expect(targetIndex(slots, 0, 145)).toBe(2)
  })

  it('moves left by the trailing edge', () => {
    // Item 2's left edge is at 174; item 1's center is at 112, item 0's at 25.
    expect(targetIndex(slots, 2, -61)).toBe(2)
    expect(targetIndex(slots, 2, -63)).toBe(1)
    expect(targetIndex(slots, 2, -150)).toBe(0)
  })
})

describe('shiftFor', () => {
  it('moves the passed items back by the dragged item’s width plus the gap', () => {
    expect(gapAround(slots, 0)).toBe(12)
    expect(shiftFor(slots, 0, 2, 1)).toBe(-62)
    expect(shiftFor(slots, 0, 2, 2)).toBe(-62)
    expect(shiftFor(slots, 0, 1, 2)).toBe(0)
  })

  it('moves items forward when dragging toward the start', () => {
    expect(shiftFor(slots, 2, 0, 0)).toBe(52)
    expect(shiftFor(slots, 2, 0, 1)).toBe(52)
    expect(shiftFor(slots, 2, 1, 0)).toBe(0)
  })

  it('leaves the dragged item alone', () => {
    expect(shiftFor(slots, 1, 2, 1)).toBe(0)
  })
})

describe('dropOffset', () => {
  it('lands the item flush with the shifted neighbors', () => {
    // Dropped at the end, item 0 ends where item 2 used to end.
    expect(dropOffset(slots, 0, 2)).toBe(164)
    // Item 2 moved to the front starts where item 0 started.
    expect(dropOffset(slots, 2, 0)).toBe(-174)
    expect(dropOffset(slots, 1, 1)).toBe(0)
  })
})

describe('clampDelta', () => {
  it('keeps the dragged item within the list', () => {
    expect(clampDelta(slots, 1, -500)).toBe(-62)
    expect(clampDelta(slots, 1, 500)).toBe(52)
    expect(clampDelta(slots, 1, 10)).toBe(10)
  })
})
