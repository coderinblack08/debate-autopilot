import { describe, expect, it } from 'vitest'
import {
  applyBlockMatches,
  blockCellSource,
  buildExportRequest,
  buildExportSection,
  collect2ACArguments,
  countFlowsWithSpeech
} from './blockMatching'
import { speechesFor, type Flow } from './flows'

const attachment = { path: '/blocks/cp.docx', name: 'CP Blocks' }
const blocks = [
  { index: 0, heading: 'AT: Perm Do Both' },
  { index: 1, heading: 'AT: Dispo Bad' }
]

describe('collect2ACArguments', () => {
  it('collects non-empty 2AC rows and marks rows already answered in the target speech', () => {
    const rows = [
      { '2AC': '1. pdb' },
      { '2AC': '   ' },
      { '2AC': '2. dispo bad', '2NC': 'already answered' },
      { '2AC': '3. solvency deficit', '1NR': 'answered in 1NR only' }
    ]

    expect(collect2ACArguments(rows, '2NC')).toEqual([
      { row: 0, text: '1. pdb' },
      { row: 2, text: '2. dispo bad', answered: true },
      { row: 3, text: '3. solvency deficit' }
    ])

    expect(collect2ACArguments(rows, '1NR')).toEqual([
      { row: 0, text: '1. pdb' },
      { row: 2, text: '2. dispo bad' },
      { row: 3, text: '3. solvency deficit', answered: true }
    ])
  })
})

describe('applyBlockMatches', () => {
  it('writes matched headings as linked heading cells and never overwrites existing target cells', () => {
    const speeches = speechesFor('neg')
    const rows = [
      { '2AC': '1. pdb' },
      { '2AC': '2. dispo bad', '2NC': 'Keep my analytic' }
    ]

    const result = applyBlockMatches(rows, speeches, '2NC', attachment, blocks, [
      { row: 0, blockIndex: 0, confidence: 0.96 },
      { row: 1, blockIndex: 1, confidence: 0.99 }
    ])

    expect(result.inserted).toBe(1)
    expect(result.rows[0]['2NC']).toBe('AT: Perm Do Both')
    expect(result.rows[0].src?.['2NC']).toEqual(blockCellSource(attachment, blocks[0]))
    expect(result.rows[1]['2NC']).toBe('Keep my analytic')
    expect(result.rows[1].src?.['2NC']).toBeUndefined()
  })
})

describe('buildExportSection & buildExportRequest', () => {
  it('preserves row order across typed cells, matched blocks, and CardMirror insertions', () => {
    const flow: Flow = {
      id: 'f1',
      name: 'Advantage CP',
      side: 'neg',
      attachment,
      rows: [
        { '2NC': 'Overview - extend net benefit' },
        {
          '2AC': '1. pdb',
          '2NC': 'AT: Perm Do Both',
          src: { '2NC': blockCellSource(attachment, blocks[0]) }
        },
        {
          '2NC': 'CP solves the aff\nSmith 25',
          src: {
            '2NC': {
              token: 'cm-tok-1',
              title: 'CP Blocks',
              cites: [1],
              card: { body: 'Full card body', highlighted: 'card body' }
            }
          }
        },
        { '2NC': 'Extend solvency', ext: { '2NC': true } }
      ]
    }

    const section = buildExportSection(flow, '2NC')
    expect(section.items).toEqual([
      { kind: 'text', text: 'Overview - extend net benefit' },
      { kind: 'block', docPath: '/blocks/cp.docx', blockIndex: 0, heading: 'AT: Perm Do Both' },
      {
        kind: 'cardmirror',
        text: 'CP solves the aff\nSmith 25',
        cites: [1],
        title: 'CP Blocks',
        card: { body: 'Full card body', highlighted: 'card body' },
        attachedPath: '/blocks/cp.docx'
      },
      { kind: 'text', text: 'Extend solvency', extended: true }
    ])

    const other: Flow = {
      id: 'f2',
      name: 'Politics DA',
      side: 'neg',
      rows: [{ '2NC': 'Extend uniqueness' }]
    }

    expect(countFlowsWithSpeech([flow, other], '2NC')).toBe(2)

    const activeReq = buildExportRequest([flow, other], 'f1', '2NC', 'active', 'Round 3')
    expect(activeReq?.suggestedName).toBe('Advantage CP - 2NC')
    expect(activeReq?.sections).toHaveLength(1)

    const allReq = buildExportRequest([flow, other], 'f1', '2NC', 'all', 'Round 3')
    expect(allReq?.suggestedName).toBe('Round 3 - 2NC')
    expect(allReq?.sections.map((s) => s.flowName)).toEqual(['Advantage CP', 'Politics DA'])
  })
})
