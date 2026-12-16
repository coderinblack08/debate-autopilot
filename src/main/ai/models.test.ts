import { describe, expect, it } from 'vitest'
import { costMicros, MODEL, OPUS_MODEL } from './models'

describe('costMicros', () => {
  it('prices input and output by model', () => {
    expect(costMicros({ model: MODEL, input_tokens: 1_000_000, output_tokens: 0 })).toBe(2_000_000)
    expect(costMicros({ model: OPUS_MODEL, input_tokens: 1_000, output_tokens: 500 })).toBe(14_000)
  })

  it('never undercharges a model it has no price for', () => {
    const usage = { input_tokens: 1_000, output_tokens: 1_000 }
    expect(costMicros({ model: 'claude-something-new', ...usage })).toBeGreaterThan(costMicros({ model: OPUS_MODEL, ...usage }))
  })
})
