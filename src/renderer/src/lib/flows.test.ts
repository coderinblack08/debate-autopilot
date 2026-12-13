import { describe, expect, it } from 'vitest'
import { SPEECHES, newFlow, speechColumn, speechesFor } from './flows'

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
