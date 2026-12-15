import { describe, expect, it } from 'vitest'
import type { Row, Speech } from '@/lib/flows'
import { newCells } from './changes'

const NEG: Speech[] = ['1NC', '2AC', '2NC', '1NR', '1AR', '2NR', '2AR']

describe('newCells', () => {
  it('reports cells that gained text', () => {
    const prev: Row[] = [{ '1NC': 'Uniqueness' }]
    const next: Row[] = [{ '1NC': 'Uniqueness', '2AC': 'Non-unique' }, { '1NC': 'Link' }]
    expect(newCells(prev, next, NEG)).toEqual([
      { kind: 'text', r: 0, c: 1 },
      { kind: 'text', r: 1, c: 0 }
    ])
  })

  it('reports extensions and highlights, but not edits or clears', () => {
    const prev: Row[] = [{ '1NC': 'a', '2AC': 'b', '2NC': 'c' }]
    const next: Row[] = [{ '1NC': 'a!', '2AC': '', '2NC': 'c', ext: { '2NC': true }, hl: { '1NC': true } }]
    expect(newCells(prev, next, NEG)).toEqual([
      { kind: 'highlight', r: 0, c: 0 },
      { kind: 'extend', r: 0, c: 2 }
    ])
  })

  it('ignores whitespace-only text', () => {
    expect(newCells([], [{ '1NC': '   ' }], NEG)).toEqual([])
  })

  it('reports nothing when rows were deleted', () => {
    expect(newCells([{ '1NC': 'a' }, { '1NC': 'b' }], [{ '1NC': 'b' }], NEG)).toEqual([])
  })
})
