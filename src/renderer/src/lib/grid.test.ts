import { describe, expect, it } from 'vitest'
import type { Row, Speech } from './flows'
import { applyChanges, guardCards, type CellChange } from './grid'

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
