import { describe, expect, it } from 'vitest'
import type { BlockInfo } from '../../../shared/blockfile'
import { blockCellSource } from './blockMatching'
import { speechesFor, type FlowAttachment, type Row } from './flows'
import {
  applyPreambleAndMatches,
  filterPreambleCandidates,
  preambleFromBlock,
  preambleKey,
  reorderList,
  resolvePreambleBlocks,
  sanitizePreambles,
  type PreambleBlock
} from './preamble'

const attachment: FlowAttachment = { path: '/blocks/climate-da.docx', name: 'Climate DA' }

const blocks: BlockInfo[] = [
  { index: 0, heading: 'Impact---2NC', pocket: '2NC', hat: 'Overview', tags: ['Extinction outweighs'] },
  { index: 1, heading: 'Sustainability---2NC Wall', pocket: '2NC', hat: 'Overview', tags: ['Solves warming'] },
  { index: 2, heading: 'AT: Non-Unique', pocket: '2NC', hat: 'Uniqueness' },
  { index: 3, heading: 'AT: No Link', pocket: '2NC', hat: 'Link' },
  { index: 4, heading: 'Overview', pocket: '1NR', hat: 'Case' },
  { index: 5, heading: 'Overview', pocket: '2NC', hat: 'DA' }
]

describe('resolvePreambleBlocks', () => {
  it('resolves entries in configured order even when block indices move', () => {
    const entries: PreambleBlock[] = [
      { heading: 'Sustainability---2NC Wall', pocket: '2NC', hat: 'Overview' },
      { heading: 'Impact---2NC', pocket: '2NC', hat: 'Overview' }
    ]
    const shifted = blocks.map((b, i) => ({ ...b, index: i + 10 }))
    const res = resolvePreambleBlocks(entries, shifted)

    expect(res.resolved.map((b) => b.heading)).toEqual(['Sustainability---2NC Wall', 'Impact---2NC'])
    expect(res.resolved.map((b) => b.index)).toEqual([11, 10])
    expect(res.missing).toEqual([])
    expect(res.entryIndexByBlockIndex.get(11)).toBe(0)
    expect(res.entryIndexByBlockIndex.get(10)).toBe(1)
  })

  it('disambiguates duplicate headings by pocket and hat', () => {
    const entries: PreambleBlock[] = [{ heading: 'Overview', pocket: '2NC', hat: 'DA' }]
    const res = resolvePreambleBlocks(entries, blocks)

    expect(res.resolved.map((b) => b.index)).toEqual([5])
  })

  it('falls back to heading when pocket or hat changed, and reports missing blocks', () => {
    const entries: PreambleBlock[] = [
      { heading: 'Impact---2NC', pocket: 'Renamed Pocket', hat: 'Renamed Hat' },
      { heading: 'Deleted Block', pocket: '2NC', hat: 'Overview' }
    ]
    const res = resolvePreambleBlocks(entries, blocks)

    expect(res.resolved.map((b) => b.index)).toEqual([0])
    expect(res.missing).toEqual([{ heading: 'Deleted Block', pocket: '2NC', hat: 'Overview' }])
    expect([...res.missingEntryIndices]).toEqual([1])
  })
})

describe('applyPreambleAndMatches', () => {
  const speeches = speechesFor('neg')

  it('prepends preamble rows in configured order at the top and matches existing 2AC rows underneath', () => {
    const rows: Row[] = [
      { '1NC': 'UQ', '2AC': '1. Non-unique' },
      { '1NC': 'Link', '2AC': '2. No link' }
    ]
    const preamble: PreambleBlock[] = [
      preambleFromBlock(blocks[0]),
      preambleFromBlock(blocks[1])
    ]

    const result = applyPreambleAndMatches(rows, speeches, '2NC', attachment, blocks, preamble, [
      { row: 0, blockIndex: 2, confidence: 0.96 },
      { row: 1, blockIndex: 3, confidence: 0.94 }
    ])

    expect(result.preambleInserted).toBe(2)
    expect(result.matchedInserted).toBe(2)
    expect(result.missingPreambles).toEqual([])
    expect(result.rows).toHaveLength(4)

    expect(result.rows[0]).toEqual({
      '2NC': 'Impact---2NC',
      src: { '2NC': blockCellSource(attachment, blocks[0]) }
    })
    expect(result.rows[1]).toEqual({
      '2NC': 'Sustainability---2NC Wall',
      src: { '2NC': blockCellSource(attachment, blocks[1]) }
    })
    expect(result.rows[2]['2AC']).toBe('1. Non-unique')
    expect(result.rows[2]['2NC']).toBe('AT: Non-Unique')
    expect(result.rows[3]['2AC']).toBe('2. No link')
    expect(result.rows[3]['2NC']).toBe('AT: No Link')
  })

  it('respects custom preamble ordering when inserting rows', () => {
    const rows: Row[] = [{ '2AC': '1. Non-unique' }]
    const preamble: PreambleBlock[] = [
      preambleFromBlock(blocks[1]),
      preambleFromBlock(blocks[0])
    ]

    const result = applyPreambleAndMatches(rows, speeches, '2NC', attachment, blocks, preamble, [])

    expect(result.preambleInserted).toBe(2)
    expect(result.rows.map((r) => r['2NC'])).toEqual(['Sustainability---2NC Wall', 'Impact---2NC', undefined])
    expect(result.rows[2]['2AC']).toBe('1. Non-unique')
  })

  it('does not duplicate preamble blocks already present in the target speech', () => {
    const initial: Row[] = [
      { '2NC': 'Impact---2NC', src: { '2NC': blockCellSource(attachment, blocks[0]) } },
      { '2NC': 'Sustainability---2NC Wall', src: { '2NC': blockCellSource(attachment, blocks[1]) } },
      { '2AC': '1. Non-unique' }
    ]
    const preamble: PreambleBlock[] = [preambleFromBlock(blocks[0]), preambleFromBlock(blocks[1])]

    const result = applyPreambleAndMatches(initial, speeches, '2NC', attachment, blocks, preamble, [
      { row: 2, blockIndex: 2, confidence: 0.95 }
    ])

    expect(result.preambleInserted).toBe(0)
    expect(result.matchedInserted).toBe(1)
    expect(result.rows).toHaveLength(3)
    expect(result.rows[2]['2NC']).toBe('AT: Non-Unique')
  })

  it('inserts a newly added second preamble block after an already-expanded first preamble block', () => {
    const initial: Row[] = [
      {
        '2NC': 'Impact---2NC',
        src: { '2NC': { ...blockCellSource(attachment, blocks[0]), expandedBlockId: 'g1' } }
      },
      {
        '2NC': 'Card 1',
        src: { '2NC': { token: 't1', parentBlockId: 'g1' } }
      },
      { '2AC': '1. Non-unique' }
    ]
    const preamble: PreambleBlock[] = [preambleFromBlock(blocks[0]), preambleFromBlock(blocks[1])]

    const result = applyPreambleAndMatches(initial, speeches, '2NC', attachment, blocks, preamble, [])

    expect(result.preambleInserted).toBe(1)
    expect(result.rows.map((r) => r['2NC'])).toEqual(['Impact---2NC', 'Card 1', 'Sustainability---2NC Wall', undefined])
    expect(result.rows[3]['2AC']).toBe('1. Non-unique')
  })

  it('inserts into 1NR independently of 2NC and returns the original array reference when nothing changes', () => {
    const rows: Row[] = [
      { '2NC': 'Impact---2NC', src: { '2NC': blockCellSource(attachment, blocks[0]) } }
    ]
    const preamble: PreambleBlock[] = [preambleFromBlock(blocks[0])]

    const noop = applyPreambleAndMatches(rows, speeches, '2NC', attachment, blocks, preamble, [])
    expect(noop.rows).toBe(rows)
    expect(noop.preambleInserted).toBe(0)

    const for1NR = applyPreambleAndMatches(rows, speeches, '1NR', attachment, blocks, preamble, [])
    expect(for1NR.preambleInserted).toBe(1)
    expect(for1NR.rows[0]['1NR']).toBe('Impact---2NC')
    expect(for1NR.rows[1]['2NC']).toBe('Impact---2NC')
  })
})

describe('reorderList & filterPreambleCandidates & sanitizePreambles', () => {
  it('reorders items without mutating the original array', () => {
    const orig = ['a', 'b', 'c']
    expect(reorderList(orig, 0, 2)).toEqual(['b', 'c', 'a'])
    expect(reorderList(orig, 2, 0)).toEqual(['c', 'a', 'b'])
    expect(orig).toEqual(['a', 'b', 'c'])
  })

  it('filters candidate blocks by multi-token search across heading, pocket, hat, and tags', () => {
    expect(filterPreambleCandidates(blocks, 'sust 2nc').map((b) => b.index)).toEqual([1])
    expect(filterPreambleCandidates(blocks, 'extinction').map((b) => b.index)).toEqual([0])
    expect(filterPreambleCandidates(blocks, '1nr overview').map((b) => b.index)).toEqual([4])
  })

  it('sanitizes persisted preamble maps and deduplicates entries', () => {
    const cleaned = sanitizePreambles({
      '/a.docx': [
        { heading: '  Impact---2NC  ', pocket: '2NC', hat: 'Overview' },
        { heading: 'impact---2nc', pocket: '2NC', hat: 'Overview' },
        { heading: '   ' },
        null,
        { heading: 'Sustainability---2NC Wall' }
      ],
      '/empty.docx': [],
      '/bad.docx': 'not-an-array'
    })

    expect(Object.keys(cleaned)).toEqual(['/a.docx'])
    expect(cleaned['/a.docx']).toEqual([
      { heading: 'Impact---2NC', pocket: '2NC', hat: 'Overview' },
      { heading: 'Sustainability---2NC Wall' }
    ])
    expect(preambleKey(cleaned['/a.docx'][0])).not.toBe(preambleKey(cleaned['/a.docx'][1]))
  })
})
