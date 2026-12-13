import { describe, expect, it } from 'vitest'
import { cleanHat, formatHatsPrompt, parseHatsResponse } from './formatHat'

describe('formatHatsPrompt', () => {
  it('lists each flow name, side, and sample arguments for context', () => {
    const prompt = formatHatsPrompt(
      [
        { flowName: 't minerals', side: 'neg', items: [{ kind: 'text', text: 'Interp: critical minerals only' }] },
        { flowName: 'sole exec cp', side: 'neg', items: [{ kind: 'block', docPath: '/cp.docx', blockIndex: 0, heading: 'AT: Perm Do Both' }] }
      ],
      '2NC'
    )
    expect(prompt).toContain('Speech: 2NC')
    expect(prompt).toContain('1. "t minerals" [neg] — sample args: Interp: critical minerals only')
    expect(prompt).toContain('2. "sole exec cp" [neg] — sample args: AT: Perm Do Both')
  })
})

describe('cleanHat & parseHatsResponse', () => {
  it('normalizes dashes and parses fenced JSON matching the section count', () => {
    expect(cleanHat('"T — Minerals"')).toBe('T---Minerals')
    expect(cleanHat('CP -- Sole Exec')).toBe('CP---Sole Exec')
    expect(cleanHat('K---Primacy')).toBe('K---Primacy')

    const parsed = parseHatsResponse('```json\n{"hats":["T---Minerals","K---Primacy","CP---Sole Exec"]}\n```', 3)
    expect(parsed).toEqual(['T---Minerals', 'K---Primacy', 'CP---Sole Exec'])
  })

  it('returns null when count mismatches or JSON is malformed', () => {
    expect(parseHatsResponse('{"hats":["T---Minerals"]}', 2)).toBeNull()
    expect(parseHatsResponse('not json', 1)).toBeNull()
  })
})
