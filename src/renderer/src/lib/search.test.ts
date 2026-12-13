import { describe, expect, it } from 'vitest'
import type { Flow } from './flows'
import { scoreText, searchCells, snippet } from './search'

const flow = (id: string, side: Flow['side'], rows: Flow['rows']): Flow => ({ id, name: id, side, rows })

describe('scoreText', () => {
  it('matches a substring case-insensitively and reports its range', () => {
    expect(scoreText('CONDO', 'Condo is a voter')).toMatchObject({ ranges: [[0, 5]] })
  })

  it('requires every query word, in any order', () => {
    expect(scoreText('voter condo', 'condo is a voter')?.ranges).toEqual([
      [0, 5],
      [11, 16]
    ])
    expect(scoreText('condo perm', 'condo is a voter')).toBeNull()
  })

  it('matches abbreviations as compact in-order subsequences', () => {
    expect(scoreText('strt cst', 'strat cost straight turn')).not.toBeNull()
    expect(scoreText('cndo', 'condo bad')?.ranges).toEqual([
      [0, 1],
      [2, 5]
    ])
  })

  it('rejects subsequences spread across a long cell', () => {
    expect(scoreText('cdv', 'cap is the root cause of every war and violence')).toBeNull()
  })

  it('ranks a word-start match above one inside a word', () => {
    const start = scoreText('turn', 'turn the link')!.score
    const inside = scoreText('turn', 'return the link')!.score
    expect(start).toBeGreaterThan(inside)
  })

  it('ranks a literal match above a gappy one', () => {
    expect(scoreText('condo', 'condo good')!.score).toBeGreaterThan(scoreText('cndo', 'condo good')!.score)
  })

  it('returns null for an empty query or empty text', () => {
    expect(scoreText('  ', 'condo')).toBeNull()
    expect(scoreText('condo', '')).toBeNull()
  })
})

describe('searchCells', () => {
  const flows = [
    flow('T', 'neg', [{ '1NC': 'interp: plan text', '2AR': 'dropped that reading condo precludes T' }]),
    flow('Hosp', 'aff', [{ '1AC': 'hospitality adv' }, { '2AC': 'condo is a voter', '1AR': 'condo is a voter' }])
  ]

  it('finds cells across flows with their grid position', () => {
    const hits = searchCells(flows, 'condo')
    expect(hits.map((h) => [h.flowId, h.speech, h.pos])).toEqual(
      expect.arrayContaining([
        ['T', '2AR', { r: 0, c: 6 }],
        ['Hosp', '2AC', { r: 1, c: 2 }],
        ['Hosp', '1AR', { r: 1, c: 5 }]
      ])
    )
  })

  it('puts the best match first and keeps grid order for ties', () => {
    const hits = searchCells(flows, 'condo')
    expect(hits.slice(0, 2).map((h) => h.speech)).toEqual(['2AC', '1AR'])
    expect(hits[2].speech).toBe('2AR')
  })

  it('caps the number of results and ignores blank queries', () => {
    expect(searchCells(flows, 'condo', 1)).toHaveLength(1)
    expect(searchCells(flows, '')).toEqual([])
  })

  it('skips columns the flow does not have', () => {
    const neg = flow('Off', 'neg', [{ '1AC': 'stale condo text' }])
    expect(searchCells([neg], 'condo')).toEqual([])
  })
})

describe('snippet', () => {
  it('flattens newlines and shifts ranges to match', () => {
    expect(snippet('a\n  condo', [[4, 9]])).toEqual({ text: 'a condo', ranges: [[2, 7]] })
  })

  it('keeps short leading context as is', () => {
    expect(snippet('condo is a voter', [[0, 5]])).toEqual({ text: 'condo is a voter', ranges: [[0, 5]] })
  })

  it('cuts the start of a long cell at a word boundary so the match shows', () => {
    const text = 'the aff gets to weigh the plan against the status quo and condo is a voter'
    const at = text.indexOf('condo')
    const out = snippet(text, [[at, at + 5]])
    expect(out.text.startsWith('… ')).toBe(true)
    const [s, e] = out.ranges[0]
    expect(out.text.slice(s, e)).toBe('condo')
    expect(out.text[2]).not.toBe(' ')
  })
})
