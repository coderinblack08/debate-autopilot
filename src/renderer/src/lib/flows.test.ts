import { describe, expect, it } from 'vitest'
import { SPEECHES, isBlankFlow, newFlow, speechColumn, speechesFor, type Flow } from './flows'

describe('newFlow', () => {
  it('names aff flows Adv n and neg flows Off n, counted per side', () => {
    const a1 = newFlow('aff', [])
    const n1 = newFlow('neg', [a1])
    const a2 = newFlow('aff', [a1, n1])
    const n2 = newFlow('neg', [a1, n1, a2])

    expect([a1.name, a2.name]).toEqual(['Adv 1', 'Adv 2'])
    expect([n1.name, n2.name]).toEqual(['Off 1', 'Off 2'])
  })
})

describe('isBlankFlow', () => {
  const flow = (side: Flow['side'], rows: Flow['rows']): Flow => ({ id: '1', name: 'Test', side, rows })

  it('is true for a flow with no rows, empty rows, or whitespace-only cells', () => {
    expect(isBlankFlow(newFlow('aff', []))).toBe(true)
    expect(isBlankFlow(newFlow('neg', []))).toBe(true)
    expect(isBlankFlow(flow('aff', [{}, { '1AC': '', '2AC': '   \n\t ' }]))).toBe(true)
  })

  it('is false when any speech column on that side has text', () => {
    expect(isBlankFlow(flow('aff', [{ '1AC': 'Heg decline' }]))).toBe(false)
    expect(isBlankFlow(flow('neg', [{}, { '2NR': 'Impact turn' }]))).toBe(false)
  })

  it('is false when any cell is highlighted even without text', () => {
    expect(isBlankFlow(flow('aff', [{ hl: { '1AC': true } }]))).toBe(false)
    expect(isBlankFlow(flow('neg', [{ hl: { '1NC': true } }]))).toBe(false)
  })

  it('ignores 1AC data on a neg flow, which has no 1AC column', () => {
    expect(isBlankFlow(flow('neg', [{ '1AC': 'hidden', hl: { '1AC': true } }]))).toBe(true)
  })
})

describe('speechColumn', () => {
  it('is the speech order on an aff flow', () => {
    expect(SPEECHES.map((s) => speechColumn('aff', s))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('shifts left by one on a neg flow, which starts at the 1NC', () => {
    expect(speechColumn('neg', '1NC')).toBe(0)
    expect(speechColumn('neg', '2AR')).toBe(6)
    for (const s of speechesFor('neg')) expect(speechesFor('neg')[speechColumn('neg', s)]).toBe(s)
  })

  it('puts the 1AC on the first column of a neg flow, which has no 1AC', () => {
    expect(speechColumn('neg', '1AC')).toBe(0)
  })
})
