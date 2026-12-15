import { describe, expect, it } from 'vitest'
import { SPEECHES, type Row, type Speech } from './flows'
import {
  applyChanges,
  deleteRows,
  dropMark,
  guardCards,
  isHighlighted,
  rangeChanges,
  rangeValues,
  toggleHighlight,
  type CellChange
} from './grid'

const speeches: Speech[] = ['1AC', '1NC']
const card = { token: 't1' }
const rows: Row[] = [{ '1AC': 'Card tag', src: { '1AC': card } }, { '1AC': 'analytic' }]

describe('guardCards', () => {
  it('drops text written into a card', () => {
    const changes: CellChange[] = [
      { r: 0, c: 0, value: 'edited' },
      { r: 1, c: 0, value: 'edited' }
    ]
    expect(guardCards(rows, speeches, changes)).toEqual([changes[1]])
  })

  it('lets a card be cleared, which removes its link', () => {
    const next = applyChanges(rows, speeches, guardCards(rows, speeches, [{ r: 0, c: 0, value: '' }]))
    expect(next[0]).toEqual({})
  })

  it('refuses a linked write over another card', () => {
    expect(guardCards(rows, speeches, [{ r: 0, c: 0, value: 'x', src: { token: 't2' } }])).toEqual([])
  })

  it('lets a cut card move onto the spot it was cleared from', () => {
    const changes: CellChange[] = [
      { r: 0, c: 0, value: '' },
      { r: 0, c: 0, value: 'Card tag', src: card },
      { r: 1, c: 0, value: 'moved here', src: card }
    ]
    expect(guardCards(rows, speeches, changes)).toEqual(changes)
  })

  it('treats a cell a card just moved into as read-only for later writes', () => {
    const changes: CellChange[] = [
      { r: 1, c: 0, value: 'Card tag', src: card },
      { r: 1, c: 0, value: 'overwrite' }
    ]
    expect(guardCards(rows, speeches, changes)).toEqual([changes[0]])
  })
})

const S = SPEECHES

describe('toggleHighlight', () => {
  it('highlights a cell, and a second toggle clears it', () => {
    const rows = [{ '1AC': 'a' }]
    const on = toggleHighlight(rows, S, { r0: 0, c0: 0, r1: 0, c1: 0 })
    expect(on).toEqual([{ '1AC': 'a', hl: { '1AC': true } }])
    expect(toggleHighlight(on, S, { r0: 0, c0: 0, r1: 0, c1: 0 })).toEqual([{ '1AC': 'a' }])
  })

  it('highlights the whole range when only part of it is highlighted', () => {
    const rows = toggleHighlight([{ '1AC': 'a', '1NC': 'b' }], S, { r0: 0, c0: 0, r1: 0, c1: 0 })
    const all = toggleHighlight(rows, S, { r0: 0, c0: 0, r1: 1, c1: 1 })
    for (const [r, c] of [[0, 0], [0, 1], [1, 0], [1, 1]]) expect(isHighlighted(all, S, r, c)).toBe(true)
  })

  it('keeps a highlighted blank row past the last text, and trims it once cleared', () => {
    const g = { r0: 2, c0: 1, r1: 2, c1: 1 }
    const on = toggleHighlight([{ '1AC': 'a' }], S, g)
    expect(on).toHaveLength(3)
    expect(toggleHighlight(on, S, g)).toEqual([{ '1AC': 'a' }])
  })

  it('survives clearing the text and moves with row deletes', () => {
    const on = toggleHighlight([{ '1AC': 'x' }, { '1AC': 'a' }], S, { r0: 1, c0: 0, r1: 1, c1: 0 })
    const cleared = applyChanges(on, S, [{ r: 1, c: 0, value: '' }])
    expect(isHighlighted(cleared, S, 1, 0)).toBe(true)
    expect(isHighlighted(deleteRows(on, 0, 0), S, 0, 0)).toBe(true)
  })
})

describe('rangeChanges and rangeValues', () => {
  const g = { r0: 1, c0: 0, r1: 2, c1: 1 }
  it('lists every cell of the range, row by row', () => {
    expect(rangeChanges(g, (r, c) => `${r}${c}`)).toEqual([
      { r: 1, c: 0, value: '10' },
      { r: 1, c: 1, value: '11' },
      { r: 2, c: 0, value: '20' },
      { r: 2, c: 1, value: '21' }
    ])
    expect(rangeValues(g, (r, c) => `${r}${c}`)).toEqual([
      ['10', '11'],
      ['20', '21']
    ])
  })
})

describe('dropMark', () => {
  it('removes one speech and drops the map once it is empty', () => {
    const row: Row = { '1AC': 'a', '1NC': 'b', hl: { '1AC': true, '1NC': true } }
    dropMark(row, 'hl', '1AC')
    expect(row.hl).toEqual({ '1NC': true })
    dropMark(row, 'hl', '1NC')
    expect('hl' in row).toBe(false)
  })
})
