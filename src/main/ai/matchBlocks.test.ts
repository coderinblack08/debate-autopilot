import { describe, expect, it } from 'vitest'
import { matchBlocksPrompt, parseMatchBlocksResponse, validateMatchBlocks } from './matchBlocks'

const sampleInput = {
  flowName: 'Advantage CP',
  speech: '2NC' as const,
  arguments: [
    { row: 0, text: '1. pdb' },
    { row: 2, text: '2. dispo bad', answered: true },
    { row: 4, text: '3. solvency deficit' }
  ],
  blocks: [
    { index: 0, heading: 'AT: Perm Do Both', pocket: 'CP', hat: 'Perms', tags: ['Perm severs'] },
    { index: 1, heading: 'AT: Condo Good', pocket: 'CP', hat: 'Theory' },
    { index: 2, heading: 'AT: Solvency Deficit' }
  ],
  abbreviations: 'pdb = perm do both\ncondo = conditionality'
}

describe('validateMatchBlocks', () => {
  it('accepts valid 2NC and 1NR requests and trims fields', () => {
    const out = validateMatchBlocks({
      ...sampleInput,
      speech: '1NR',
      flowName: '  CP  ',
      abbreviations: '  pdb = perm do both  '
    })
    expect(out.speech).toBe('1NR')
    expect(out.flowName).toBe('CP')
    expect(out.abbreviations).toBe('pdb = perm do both')
  })

  it('rejects speeches other than 2NC or 1NR', () => {
    expect(() => validateMatchBlocks({ ...sampleInput, speech: '2NR' })).toThrow(TypeError)
    expect(() => validateMatchBlocks({ ...sampleInput, speech: '1AC' })).toThrow(TypeError)
  })

  it('rejects requests where every 2AC argument is already answered or empty', () => {
    expect(() =>
      validateMatchBlocks({
        ...sampleInput,
        arguments: [{ row: 0, text: 'x', answered: true }]
      })
    ).toThrow(TypeError)
    expect(() => validateMatchBlocks({ ...sampleInput, blocks: [] })).toThrow(TypeError)
  })
})

describe('matchBlocksPrompt', () => {
  it('includes abbreviations, flow context, answered markers, and block metadata', () => {
    const prompt = matchBlocksPrompt(sampleInput)
    expect(prompt).toContain('Flow: Advantage CP')
    expect(prompt).toContain('Target speech: 2NC')
    expect(prompt).toContain('User abbreviations:\npdb = perm do both')
    expect(prompt).toContain('- Row 0: 1. pdb')
    expect(prompt).toContain('- Row 2 [already answered]: 2. dispo bad')
    expect(prompt).toContain('[0] AT: Perm Do Both (CP > Perms) — Tags: Perm severs')
  })
})

describe('parseMatchBlocksResponse', () => {
  it('keeps only >= 0.90 matches on eligible rows and valid block indices, sorted by row', () => {
    const raw = `\`\`\`json
{
  "matches": [
    {"row": 4, "blockIndex": 2, "confidence": 0.92},
    {"row": 0, "blockIndex": 0, "confidence": 0.98},
    {"row": 0, "blockIndex": 1, "confidence": 0.91},
    {"row": 2, "blockIndex": 1, "confidence": 0.99},
    {"row": 4, "blockIndex": 99, "confidence": 0.95},
    {"row": 4, "blockIndex": 1, "confidence": 0.89}
  ]
}
\`\`\``

    expect(parseMatchBlocksResponse(raw, sampleInput)).toEqual([
      { row: 0, blockIndex: 0, confidence: 0.98 },
      { row: 4, blockIndex: 2, confidence: 0.92 }
    ])
  })

  it('handles 0-100 percentage confidence values and malformed JSON gracefully', () => {
    expect(
      parseMatchBlocksResponse('{"matches":[{"row":0,"blockIndex":0,"confidence":95}]}', sampleInput)
    ).toEqual([{ row: 0, blockIndex: 0, confidence: 0.95 }])

    expect(parseMatchBlocksResponse('not json at all', sampleInput)).toEqual([])
  })
})
