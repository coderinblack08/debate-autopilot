import { describe, expect, it } from 'vitest'
import { SPEECHES, speechesFor, type Row } from './flows'
import { extendRange, nextSameSide, shiftColumnDown } from './extend'
import { applyChanges } from './grid'

const S = SPEECHES
const NEG = speechesFor('neg')
const col = (c: number, r0: number, r1 = r0) => ({ r0, r1, c0: c, c1: c })

describe('nextSameSide', () => {
  it('skips the other team’s speeches', () => {
    expect(S[nextSameSide(S, S.indexOf('1AC'))]).toBe('2AC')
    expect(S[nextSameSide(S, S.indexOf('2AC'))]).toBe('1AR')
    expect(S[nextSameSide(S, S.indexOf('1NC'))]).toBe('2NC')
    expect(S[nextSameSide(S, S.indexOf('1NR'))]).toBe('2NR')
  })

  it('goes from the 2NC to the 2NR, since the 1NR is the other half of the same block', () => {
    expect(S[nextSameSide(S, S.indexOf('2NC'))]).toBe('2NR')
    expect(NEG[nextSameSide(NEG, NEG.indexOf('2NC'))]).toBe('2NR')
  })

  it('has nothing after a team’s last speech', () => {
    expect(nextSameSide(S, S.indexOf('2AR'))).toBe(-1)
    expect(nextSameSide(S, S.indexOf('2NR'))).toBe(-1)
  })
})

describe('extendRange', () => {
  it('copies an argument into the team’s next speech on the same row and marks it', () => {
    const rows: Row[] = [{ '1AC': 'Warming real', '1NC': 'No warming' }]
    const res = extendRange(rows, S, col(0, 0))
    expect(res).toEqual({
      ok: true,
      rows: [{ '1AC': 'Warming real', '1NC': 'No warming', '2AC': 'Warming real', ext: { '2AC': true } }],
      target: col(2, 0)
    })
  })

  it('works on a neg flow, whose columns start at the 1NC', () => {
    const res = extendRange([{ '1NC': 'DA' }], NEG, col(0, 0))
    expect(res.ok && res.rows[0]['2NC']).toBe('DA')
    expect(res.ok && res.target.c0).toBe(NEG.indexOf('2NC'))
  })

  it('extends the 2NC into the 2NR, leaving the 1NR alone', () => {
    const res = extendRange([{ '2NC': 'Link', '1NR': 'Impact' }], S, col(S.indexOf('2NC'), 0))
    expect(res.ok && res.rows[0]).toEqual({ '2NC': 'Link', '1NR': 'Impact', '2NR': 'Link', ext: { '2NR': true } })
    expect(res.ok && res.target.c0).toBe(S.indexOf('2NR'))
  })

  it('chains: an extension can be extended again', () => {
    const first = extendRange([{ '1AC': 'A' }], S, col(0, 0))
    if (!first.ok) throw new Error()
    const second = extendRange(first.rows, S, first.target)
    expect(second.ok && second.rows[0]).toEqual({ '1AC': 'A', '2AC': 'A', '1AR': 'A', ext: { '2AC': true, '1AR': true } })
  })

  it('ignores blank rows at the ends of the selection and keeps gaps inside it', () => {
    const rows: Row[] = [{}, { '1AC': 'a' }, {}, { '1AC': 'b' }]
    const res = extendRange(rows, S, col(0, 0, 9))
    if (!res.ok) throw new Error()
    expect(res.target).toEqual(col(2, 1, 3))
    expect(res.rows.map((r) => r['2AC'])).toEqual([undefined, 'a', undefined, 'b'])
    expect(res.rows[2].ext).toBeUndefined()
  })

  it('shifts the target column down instead of overwriting it', () => {
    const rows: Row[] = [
      { '1AC': 'a', '1NC': 'x', '2AC': 'answer' },
      { '1NC': 'y', '2AC': 'below', hl: { '2AC': true } }
    ]
    const res = extendRange(rows, S, col(0, 0))
    if (!res.ok) throw new Error()
    expect(res.rows).toEqual([
      { '1AC': 'a', '1NC': 'x', '2AC': 'a', ext: { '2AC': true } },
      { '1NC': 'y', '2AC': 'answer' },
      { '2AC': 'below', hl: { '2AC': true } }
    ])
  })

  it('carries a card’s link and a highlight', () => {
    const card = { token: 't', cites: [1] }
    const rows: Row[] = [{ '1AC': 'Tag\nCite 25', src: { '1AC': card }, hl: { '1AC': true } }]
    const res = extendRange(rows, S, col(0, 0))
    expect(res.ok && res.rows[0].src).toEqual({ '1AC': card, '2AC': card })
    expect(res.ok && res.rows[0].hl).toEqual({ '1AC': true, '2AC': true })
  })

  it('refuses a selection across speeches, a last speech, or blank cells', () => {
    const rows: Row[] = [{ '1AC': 'a', '1NC': 'b', '2AR': 'c' }]
    expect(extendRange(rows, S, { r0: 0, r1: 0, c0: 0, c1: 1 }).ok).toBe(false)
    expect(extendRange(rows, S, col(7, 0)).ok).toBe(false)
    expect(extendRange(rows, S, col(0, 3, 5)).ok).toBe(false)
  })
})

describe('shiftColumnDown', () => {
  it('moves one column and leaves the others in place', () => {
    const rows: Row[] = [{ '1AC': 'a', '1NC': 'x' }, { '1AC': 'b' }]
    expect(shiftColumnDown(rows, '1AC', 0, 1)).toEqual([{ '1NC': 'x' }, { '1AC': 'a' }, { '1AC': 'b' }])
  })
})

describe('extension mark', () => {
  const rows: Row[] = [{ '2AC': 'a', ext: { '2AC': true } }]
  const S2 = ['2AC'] as const

  it('survives an edit', () => {
    expect(applyChanges(rows, [...S2], [{ r: 0, c: 0, value: 'a, conceded' }])[0].ext).toEqual({ '2AC': true })
  })

  it('goes when the cell is emptied or typed over', () => {
    expect(applyChanges(rows, [...S2], [{ r: 0, c: 0, value: '' }])).toEqual([])
    expect(applyChanges(rows, [...S2], [{ r: 0, c: 0, value: 'new', ext: false }])[0]).toEqual({ '2AC': 'new' })
  })
})
