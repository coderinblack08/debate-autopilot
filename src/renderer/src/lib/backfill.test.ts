import { describe, expect, it } from 'vitest'
import type { SpeechSection } from '../../../shared/backfill/types'
import type { Flow } from './flows'
import {
  applyBackfill,
  autoAssignSections,
  backfillSummary,
  cleanSectionName,
  existingSpeechCellCount,
  isBackfillSource,
  overwrittenFlows
} from './backfill'

const sec = (id: string, title: string, hintSide: 'aff' | 'neg', items: SpeechSection['items']): SpeechSection => ({
  id,
  title,
  hintSide,
  items
})

describe('cleanSectionName', () => {
  it('strips common speech and AT prefixes', () => {
    expect(cleanSectionName('1NC - Politics DA')).toBe('Politics DA')
    expect(cleanSectionName('AT: Adv 1 - Warming')).toBe('Adv 1 - Warming')
    expect(cleanSectionName('A/T Solvency')).toBe('Solvency')
    expect(cleanSectionName('Off 2 - States CP')).toBe('States CP')
    expect(cleanSectionName('Cap K')).toBe('Cap K')
  })
})

describe('autoAssignSections', () => {
  it('matches existing flows by name, abbreviation, and 1AC content, creating flows for the rest', () => {
    const flows: Flow[] = [
      {
        id: 'adv1',
        name: 'Adv 1',
        side: 'aff',
        rows: [{ '1AC': 'Climate warming causes runaway extinction' }]
      },
      {
        id: 'adv2',
        name: 'Adv 2',
        side: 'aff',
        rows: [{ '1AC': 'US economy collapses without federal investment' }]
      },
      {
        id: 'ptx',
        name: 'Ptx',
        side: 'neg',
        rows: [{ '1NC': 'bill passes now' }]
      },
      {
        id: 't',
        name: 'T',
        side: 'neg',
        rows: []
      }
    ]

    const sections: SpeechSection[] = [
      sec('s1', 'Topicality - USFG', 'neg', [{ kind: 'analytic', text: 'Interp' }]),
      sec('s2', 'Politics DA', 'neg', [{ kind: 'card', tag: 'Bill passes', cite: 'Smith 24' }]),
      sec('s3', 'States CP', 'neg', [{ kind: 'analytic', text: 'Text: 50 states' }]),
      sec('s4', 'Warming', 'aff', [{ kind: 'card', tag: 'No warming', cite: 'Lee 23' }]),
      sec('s5', 'Econ', 'aff', [{ kind: 'analytic', text: 'No recession' }])
    ]

    const assigned = autoAssignSections(sections, flows, '1NC')
    expect(assigned.map((a) => a.target)).toEqual([
      { kind: 'existing', flowId: 't' },
      { kind: 'existing', flowId: 'ptx' },
      { kind: 'create', name: 'States CP', side: 'neg' },
      { kind: 'existing', flowId: 'adv1' },
      { kind: 'existing', flowId: 'adv2' }
    ])
  })

  it('proposes creating all flows when the round is empty', () => {
    const sections = [
      sec('s1', '1NC - T - USFG', 'neg', [{ kind: 'analytic', text: 'Interp' }]),
      sec('s2', 'AT: Solvency', 'aff', [{ kind: 'analytic', text: 'Alt causes' }])
    ]
    const assigned = autoAssignSections(sections, [], '1NC')
    expect(assigned.map((a) => a.target)).toEqual([
      { kind: 'create', name: 'T - USFG', side: 'neg' },
      { kind: 'create', name: 'Solvency', side: 'aff' }
    ])
  })
})

describe('overwrittenFlows', () => {
  it('flags only targeted existing flows that already have non-empty 1NC cells', () => {
    const flows: Flow[] = [
      { id: 'adv1', name: 'Adv 1', side: 'aff', rows: [{ '1AC': 'Warming', '1NC': 'old note 1' }, { '1NC': 'old note 2' }] },
      { id: 'adv2', name: 'Adv 2', side: 'aff', rows: [{ '1AC': 'Econ' }] },
      { id: 'da', name: 'Politics DA', side: 'neg', rows: [{ '1NC': 'rough uniq' }] }
    ]
    const s1 = sec('s1', 'Adv 1', 'aff', [{ kind: 'analytic', text: 'new' }])
    const s2 = sec('s2', 'Adv 2', 'aff', [{ kind: 'analytic', text: 'new' }])
    const s3 = sec('s3', 'Politics DA', 'neg', [{ kind: 'analytic', text: 'new' }])

    expect(existingSpeechCellCount(flows[0], '1NC')).toBe(2)
    expect(existingSpeechCellCount(flows[1], '1NC')).toBe(0)

    const warnings = overwrittenFlows(
      [
        { section: s1, target: { kind: 'existing', flowId: 'adv1' } },
        { section: s2, target: { kind: 'existing', flowId: 'adv2' } },
        { section: s3, target: { kind: 'skip' } }
      ],
      flows,
      '1NC'
    )
    expect(warnings.map((w) => ({ id: w.flow.id, count: w.count }))).toEqual([{ id: 'adv1', count: 2 }])
  })
})

describe('applyBackfill', () => {
  it('overwrites only the 1NC column of matched flows, preserves 1AC/2AC, and creates new flows', () => {
    const flows: Flow[] = [
      {
        id: 'adv1',
        name: 'Adv 1',
        side: 'aff',
        rows: [
          { '1AC': 'Warming kills', '1NC': 'old 1nc 1', '2AC': 'keep 2ac' },
          { '1AC': 'Impact is extinction', '1NC': 'old 1nc 2' },
          { '1NC': 'old leftover 1nc 3' }
        ]
      }
    ]

    const assignments = [
      {
        section: sec('s1', 'Adv 1', 'aff', [
          { kind: 'analytic', text: '1. No warming threshold' },
          {
            kind: 'card',
            tag: 'Adaptation solves',
            cite: 'Lee 23',
            card: { body: 'Cities adapt fast.', highlighted: 'adapt fast' }
          }
        ]),
        target: { kind: 'existing' as const, flowId: 'adv1' }
      },
      {
        section: sec('s2', 'Politics DA', 'neg', [
          { kind: 'heading', text: 'Uniqueness' },
          {
            kind: 'card',
            tag: 'Bill passes now',
            cite: 'Smith 24',
            card: { body: 'Votes locked.' }
          }
        ]),
        target: { kind: 'create' as const, name: 'Politics DA', side: 'neg' as const }
      }
    ]

    let seq = 0
    const res = applyBackfill(flows, assignments, '1NC vs Wake', '1NC', () => `id-${++seq}`)

    expect(res.updatedIds).toEqual(['adv1'])
    expect(res.createdIds).toHaveLength(1)
    expect(res.flows[1].id).toBe(res.createdIds[0])
    expect(res.focusFlowId).toBe('adv1')
    expect(res.stats).toEqual({ updatedFlows: 1, createdFlows: 1, cards: 2, analytics: 1 })
    expect(backfillSummary('1NC', res)).toBe('Backfilled the 1NC into Adv 1, plus a new flow Politics DA.')

    // Existing Adv 1 flow: 1AC and 2AC intact, 1NC overwritten and old row 2 cleared & trimmed!
    const adv1 = res.flows[0]
    expect(adv1.rows).toHaveLength(2)
    expect(adv1.rows[0]['1AC']).toBe('Warming kills')
    expect(adv1.rows[0]['2AC']).toBe('keep 2ac')
    expect(adv1.rows[0]['1NC']).toBe('1. No warming threshold')
    expect(adv1.rows[0].src?.['1NC']).toBeUndefined() // analytics are plain editable cells

    expect(adv1.rows[1]['1AC']).toBe('Impact is extinction')
    expect(adv1.rows[1]['1NC']).toBe('Adaptation solves\nLee 23')
    expect(isBackfillSource(adv1.rows[1].src?.['1NC'])).toBe(true)
    expect(adv1.rows[1].src?.['1NC']).toMatchObject({
      title: '1NC vs Wake',
      cites: [1],
      card: { body: 'Cities adapt fast.', highlighted: 'adapt fast' }
    })

    // Newly created Politics DA flow: neg side, 1NC in column 0 with heading + card!
    const da = res.flows[1]
    expect(da.name).toBe('Politics DA')
    expect(da.side).toBe('neg')
    expect(da.rows[0]['1NC']).toBe('Uniqueness')
    expect(da.rows[0].src?.['1NC']?.heading).toBe(true)
    expect(da.rows[1]['1NC']).toBe('Bill passes now\nSmith 24')
    expect(da.rows[1].src?.['1NC']?.cites).toEqual([1])
  })

  it('merges multiple sections targeting the same flow with heading separators', () => {
    const flows: Flow[] = [{ id: 'case', name: 'Case', side: 'aff', rows: [] }]
    const assignments = [
      {
        section: sec('s1', 'AT: Warming', 'aff', [{ kind: 'analytic', text: 'No warming' }]),
        target: { kind: 'existing' as const, flowId: 'case' }
      },
      {
        section: sec('s2', 'AT: Solvency', 'aff', [{ kind: 'analytic', text: 'Alt causes' }]),
        target: { kind: 'existing' as const, flowId: 'case' }
      }
    ]
    let seq = 0
    const res = applyBackfill(flows, assignments, '1NC', '1NC', () => `id-${++seq}`)
    const rows = res.flows[0].rows
    expect(rows.map((r) => r['1NC'] ?? '')).toEqual(['Warming', 'No warming', '', 'Solvency', 'Alt causes'])
    expect(rows[0].src?.['1NC']?.heading).toBe(true)
    expect(rows[3].src?.['1NC']?.heading).toBe(true)
  })
})
