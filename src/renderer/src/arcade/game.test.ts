import { describe, expect, it } from 'vitest'
import type { Row, Speech } from '@/lib/flows'
import {
  calloutFor,
  CELLS_PER_LEVEL,
  COMBO_WINDOW_MS,
  diffRows,
  INITIAL,
  keysPerMinute,
  play,
  rankFor,
  sizeLabel,
  unanswered
} from './game'

const NEG: Speech[] = ['1NC', '2AC', '2NC', '1NR', '1AR', '2NR', '2AR']

describe('diffRows', () => {
  it('reports new cells, and whether they answer the column before', () => {
    const prev: Row[] = [{ '1NC': 'Uniqueness' }]
    const next: Row[] = [{ '1NC': 'Uniqueness', '2AC': 'Non-unique' }, { '1NC': 'Link' }]
    expect(diffRows(prev, next, NEG)).toEqual([
      { kind: 'cell', r: 0, c: 1, text: 'Non-unique', answers: true },
      { kind: 'cell', r: 1, c: 0, text: 'Link', answers: false }
    ])
  })

  it('reports edits, clears, extensions and highlights', () => {
    const prev: Row[] = [{ '1NC': 'a', '2AC': 'b', '2NC': 'c' }]
    const next: Row[] = [{ '1NC': 'a!', '2AC': '', '2NC': 'c', ext: { '2NC': true }, hl: { '1NC': true } }]
    expect(diffRows(prev, next, NEG).map((e) => e.kind)).toEqual(['edit', 'highlight', 'clear', 'extend'])
  })

  it('ignores whitespace-only text', () => {
    expect(diffRows([], [{ '1NC': '   ' }], NEG)).toEqual([])
  })

  it('scores nothing when rows were deleted', () => {
    expect(diffRows([{ '1NC': 'a' }, { '1NC': 'b' }], [{ '1NC': 'b' }], NEG)).toEqual([])
  })

  it('calls a row with every column filled a full flow', () => {
    const full = Object.fromEntries(NEG.map((s) => [s, 'x'])) as Row
    const { '2AR': _, ...almost } = full
    const events = diffRows([almost], [full], NEG)
    expect(events.at(-1)).toEqual({ kind: 'fullRow', r: 0 })
  })
})

describe('unanswered', () => {
  it('counts arguments with nothing beside them in the next column', () => {
    const rows: Row[] = [{ '1NC': 'A', '2AC': 'answer' }, { '1NC': 'B' }, { '1NC': 'C' }]
    expect(unanswered(rows, NEG, 0)).toBe(2)
  })

  it('counts an answer that starts lower in the argument’s span', () => {
    const rows: Row[] = [{ '1NC': 'A' }, { '2AC': 'answer on the second row' }, { '1NC': 'B' }]
    expect(unanswered(rows, NEG, 0)).toBe(1)
  })

  it('is zero past the last column', () => {
    expect(unanswered([{ '2AR': 'x' }], NEG, NEG.length - 1)).toBe(0)
  })
})

describe('shouts', () => {
  it('names debate moves', () => {
    expect(calloutFor('link turn - plan solves')).toBe('TURN!')
    expect(calloutFor('pdb')).toBe('PERM')
    expect(calloutFor('they conceded the alt')).toBe('CONCEDED!')
    expect(calloutFor('just some text')).toBeNull()
  })

  it('sizes cells by word count', () => {
    expect(sizeLabel('no')).toBe('SINGLE')
    expect(sizeLabel('no impact here')).toBe('DOUBLE')
    expect(sizeLabel('one two three four five six seven')).toBe('TRIPLE')
    expect(sizeLabel(Array(12).fill('w').join(' '))).toBe('MEGA')
  })
})

describe('play', () => {
  const cell = (text: string, answers = false) => ({ kind: 'cell' as const, r: 0, c: 0, text, answers })

  it('builds a combo while cells keep coming, and drops it after the window', () => {
    let s = play(INITIAL, [cell('one')], 1000).state
    s = play(s, [cell('two')], 2000).state
    expect(s.combo).toBe(2)
    s = play(s, [cell('three')], 2000 + COMBO_WINDOW_MS + 1).state
    expect(s.combo).toBe(1)
  })

  it('pays more for a combo and for back-to-back answers', () => {
    const first = play(INITIAL, [cell('x', true)], 0).state
    const second = play(first, [cell('x', true)], 1)
    expect(second.state.score - first.score).toBeGreaterThan(first.score)
    expect(second.state.backToBack).toBe(2)
    expect(second.shouts[0].sub).toContain('B2B')
  })

  it('levels up every CELLS_PER_LEVEL cells', () => {
    let s = INITIAL
    let shouts: string[] = []
    for (let i = 0; i < CELLS_PER_LEVEL; i++) {
      const out = play(s, [cell('x')], i)
      s = out.state
      shouts = out.shouts.map((x) => x.text)
    }
    expect(s.level).toBe(2)
    expect(shouts).toContain('LEVEL 2')
  })
})

describe('meters', () => {
  it('ranks scores', () => {
    expect(rankFor(0)).toBe('D')
    expect(rankFor(12_000)).toBe('A')
    expect(rankFor(1_000_000)).toBe('X')
  })

  it('measures keys per minute over the window', () => {
    expect(keysPerMinute([9_000, 9_500, 10_000, 500], 10_000, 1_000)).toBe(180)
  })
})

describe('abominations', () => {
  it('draws the same monster for the same seed, inside its 12×12 box', async () => {
    const { makeAbomination, SPRITE } = await import('./sprites')
    const a = makeAbomination(7)
    expect(makeAbomination(7)).toEqual(a)
    expect(makeAbomination(8)).not.toEqual(a)
    for (const frame of a.frames) {
      expect(frame).toHaveLength(SPRITE)
      for (const row of frame) expect(row).toHaveLength(SPRITE)
    }
  })
})
