import { describe, expect, it } from 'vitest'
import { planPrompt, validatePlan, validatePlanInput } from './planBackfill'

const input = validatePlanInput({
  speech: '1NC',
  outline: [
    { kind: 'heading', level: 1, text: '1NC---TOC---Round 3' },
    { kind: 'heading', level: 3, text: '1NC' },
    { kind: 'analytic', text: 'Capitalism K' },
    { kind: 'card', tag: 'Extraction is capitalist.', cite: 'Silva 22' },
    { kind: 'heading', level: 2, text: 'Advantage' },
    { kind: 'heading', level: 3, text: 'Warming---1NC' },
    { kind: 'card', tag: 'No warming impact.' }
  ],
  flows: [{ id: 'adv1', name: 'Adv 1', side: 'aff', notes: ['Warming causes extinction', '', 7] }]
})

describe('validatePlanInput', () => {
  it('normalizes the outline and flows, dropping junk notes', () => {
    expect(input.flows).toEqual([{ id: 'adv1', name: 'Adv 1', side: 'aff', notes: ['Warming causes extinction'] }])
    expect(input.outline[3]).toEqual({ kind: 'card', tag: 'Extraction is capitalist.', cite: 'Silva 22' })
  })

  it('refuses anything that isn’t a 1NC outline', () => {
    expect(() => validatePlanInput({ speech: '2AC', outline: [{ kind: 'analytic', text: 'x' }], flows: [] })).toThrow(TypeError)
    expect(() => validatePlanInput({ speech: '1NC', outline: [], flows: [] })).toThrow(TypeError)
    expect(() => validatePlanInput({ speech: '1NC', outline: [{ kind: 'analytic', text: 'x' }], flows: [{ name: 'no id' }] })).toThrow(TypeError)
  })
})

describe('planPrompt', () => {
  it('numbers every outline line and lists flows with their notes', () => {
    const prompt = planPrompt(input)
    expect(prompt).toContain('- id=adv1 | aff | “Adv 1” — notes: “Warming causes extinction”')
    expect(prompt).toContain('2. analytic: Capitalism K')
    expect(prompt).toContain('3. card: Extraction is capitalist. — Silva 22')
    expect(prompt).toContain('5. H3: Warming---1NC')
  })
})

describe('validatePlan', () => {
  it('keeps valid positions in order and points only at flows that exist', () => {
    const plan = validatePlan(
      {
        positions: [
          { start: 4, end: 6, name: 'Adv 1', side: 'aff', flowId: 'adv1' },
          { start: 1, end: 3, name: 'Cap K', side: 'neg', flowId: 'made-up' }
        ],
        omit: [0, 1, 1, 99]
      },
      input
    )
    expect(plan).toEqual({
      positions: [
        { start: 1, end: 3, name: 'Cap K', side: 'neg', flowId: null },
        { start: 4, end: 6, name: 'Adv 1', side: 'aff', flowId: 'adv1' }
      ],
      omit: [0, 1]
    })
  })

  it('drops positions that overlap or fall outside the outline', () => {
    const plan = validatePlan(
      {
        positions: [
          { start: 1, end: 4, name: 'A', side: 'neg', flowId: '' },
          { start: 3, end: 6, name: 'B', side: 'aff', flowId: '' },
          { start: 5, end: 40, name: 'C', side: 'aff', flowId: '' },
          { start: 6, end: 5, name: 'D', side: 'aff', flowId: '' }
        ],
        omit: []
      },
      input
    )
    expect(plan.positions.map((p) => p.name)).toEqual(['A'])
  })

  it('throws when nothing usable came back', () => {
    expect(() => validatePlan({ positions: [], omit: [] }, input)).toThrow()
    expect(() => validatePlan(null, input)).toThrow()
  })
})
