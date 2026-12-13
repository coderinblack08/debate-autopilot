import { describe, expect, it } from 'vitest'
import { REACH, dropIndex, gapAt, lineAnchor, type Box } from './sortable-math'

// Three tabs of different widths in a 36px row, 12px apart: centers at 30, 122 and 222.
const tabs: Box[] = [
  { left: 0, top: 40, width: 60, height: 36 },
  { left: 72, top: 40, width: 100, height: 36 },
  { left: 184, top: 40, width: 76, height: 36 }
]
// Three 28px sidebar rows, 1px apart: centers at 14, 43 and 72.
const rows: Box[] = [0, 29, 58].map((top) => ({ left: 8, top, width: 208, height: 28 }))

describe('gapAt', () => {
  it('counts the items whose center the pointer has passed', () => {
    expect(gapAt(tabs, 'x', { x: -20, y: 58 })).toBe(0)
    expect(gapAt(tabs, 'x', { x: 29, y: 58 })).toBe(0)
    expect(gapAt(tabs, 'x', { x: 31, y: 58 })).toBe(1)
    expect(gapAt(tabs, 'x', { x: 121, y: 58 })).toBe(1)
    expect(gapAt(tabs, 'x', { x: 123, y: 58 })).toBe(2)
    expect(gapAt(tabs, 'x', { x: 900, y: 58 })).toBe(3)
  })

  it('works down a vertical list', () => {
    expect(gapAt(rows, 'y', { x: 100, y: 13 })).toBe(0)
    expect(gapAt(rows, 'y', { x: 100, y: 44 })).toBe(2)
    expect(gapAt(rows, 'y', { x: 100, y: 500 })).toBe(3)
  })

  it('gives up once the pointer strays too far to the side of the list', () => {
    expect(gapAt(tabs, 'x', { x: 100, y: 76 + REACH })).toBe(1)
    expect(gapAt(tabs, 'x', { x: 100, y: 76 + REACH + 1 })).toBeNull()
    expect(gapAt(tabs, 'x', { x: 100, y: 40 - REACH - 1 })).toBeNull()
    expect(gapAt(rows, 'y', { x: 216 + REACH + 1, y: 40 })).toBeNull()
  })

  it('has no gap in an empty list', () => {
    expect(gapAt([], 'x', { x: 0, y: 0 })).toBeNull()
  })
})

describe('dropIndex', () => {
  it('stays put in the gaps on either side of the dragged item', () => {
    expect(dropIndex(2, 2)).toBeNull()
    expect(dropIndex(2, 3)).toBeNull()
    expect(dropIndex(2, null)).toBeNull()
  })

  it('moves back to the gap itself and forward to one less, since the item leaves a hole', () => {
    expect(dropIndex(2, 0)).toBe(0)
    expect(dropIndex(2, 1)).toBe(1)
    expect(dropIndex(2, 4)).toBe(3)
    expect(dropIndex(0, 5)).toBe(4)
  })

  it('matches removing the item and inserting it at the result', () => {
    const list = ['a', 'b', 'c', 'd', 'e']
    for (let from = 0; from < list.length; from++) {
      for (let gap = 0; gap <= list.length; gap++) {
        // Mark the gap in the original list, then pull the item out: the reference answer.
        const marked: (string | null)[] = [...list]
        marked.splice(gap, 0, null)
        const want = marked.filter((v) => v !== list[from]).map((v) => v ?? list[from])
        const to = dropIndex(from, gap)
        const got = [...list]
        if (to !== null) got.splice(to, 0, ...got.splice(from, 1))
        expect(got).toEqual(want)
      }
    }
  })
})

describe('lineAnchor', () => {
  it('draws before the item that follows the gap', () => {
    expect(lineAnchor(4, 0)).toEqual({ index: 0, after: false, end: true })
    expect(lineAnchor(4, 2)).toEqual({ index: 2, after: false, end: false })
  })

  it('draws after the last item for the final gap', () => {
    expect(lineAnchor(4, 4)).toEqual({ index: 3, after: true, end: true })
  })
})
