import { describe, expect, it } from 'vitest'
import type { SpeechBlock } from '../../../shared/backfill/types'
import { assignmentsFromPlan, cleanHeading, fallbackAssignments, flowSummaries, outlineFor } from './backfillPlan'
import type { Flow } from './flows'

const card = (tag: string, cite = 'Smith 24'): SpeechBlock => ({ kind: 'card', tag, cite, card: { body: `${tag} body` } })
const h = (level: 1 | 2 | 3, text: string): SpeechBlock => ({ kind: 'heading', level, text })
const a = (text: string): SpeechBlock => ({ kind: 'analytic', text })

// The layout of both example 1NCs: a title, an OFF wrapper, one "1NC" block per position
// named by the line under it, then an H2 per advantage with blocks under it.
const glenbrooks: SpeechBlock[] = [
  h(1, '1NC---Glenbrooks---Round 4'),
  a('Note: the affirmative is new.'),
  h(2, 'OFF'),
  h(3, '1NC'),
  a('Topicality'),
  card('‘NHI’ is multipayer, NOT single-payer.'),
  a('Vote neg for PRECISION.'),
  h(3, '1NC'),
  a('Courts CP'),
  a('The United States federal judiciary ought to hold...'),
  card('The CP solves.'),
  h(2, 'Adv---Resiliency'),
  h(3, 'Turn---1NC'),
  card('Single payer collapses hospitals.'),
  h(3, 'AT: Impact---Taiwan---1NC'),
  card('No Taiwan war.'),
  h(2, 'Adv---Coverage'),
  h(3, 'Coverage---Solvency---1NC'),
  a('Alt causes to uninsurance.')
]

const round: Flow[] = [
  { id: 'adv1', name: 'Adv 1', side: 'aff', rows: [{ '1AC': 'NHI boosts health system resiliency' }, { '1AC': '' }, { '1AC': 'Pandemics' }] },
  { id: 'adv2', name: 'Adv 2', side: 'aff', rows: [{ '1AC': 'Millions lose coverage' }] },
  { id: 'courts', name: 'Courts', side: 'neg', rows: [] }
]

describe('cleanHeading', () => {
  it('drops speech labels and turns Verbatim dashes into a readable separator', () => {
    expect(cleanHeading('AT: Impact---Taiwan---1NC')).toBe('AT: Impact – Taiwan')
    expect(cleanHeading('Warming---1NC')).toBe('Warming')
    expect(cleanHeading('1NC')).toBe('')
    expect(cleanHeading('Adv---Resiliency')).toBe('Adv – Resiliency')
  })
})

describe('outlineFor / flowSummaries', () => {
  it('sends tags and cites but never card bodies', () => {
    expect(outlineFor([card('Tag', 'Cite 24')])).toEqual([{ kind: 'card', tag: 'Tag', cite: 'Cite 24' }])
  })

  it('summarizes each flow by its first column’s filled cells', () => {
    expect(flowSummaries(round)[0]).toEqual({ id: 'adv1', name: 'Adv 1', side: 'aff', notes: ['NHI boosts health system resiliency', 'Pandemics'] })
  })
})

describe('assignmentsFromPlan', () => {
  it('builds sections from the plan, leaving out omitted lines, naming lines and placeholder headings', () => {
    const assigned = assignmentsFromPlan(
      glenbrooks,
      {
        positions: [
          { start: 3, end: 6, name: 'T-NHI', side: 'neg', flowId: null },
          { start: 7, end: 10, name: 'Courts CP', side: 'neg', flowId: 'courts' },
          { start: 11, end: 15, name: 'Resiliency', side: 'aff', flowId: 'adv1' },
          { start: 16, end: 18, name: 'Coverage', side: 'aff', flowId: 'deleted-since' }
        ],
        omit: [0, 1, 2]
      },
      round
    )
    expect(assigned.map((x) => x.target)).toEqual([
      { kind: 'create', name: 'T-NHI', side: 'neg' },
      { kind: 'existing', flowId: 'courts' },
      { kind: 'existing', flowId: 'adv1' },
      { kind: 'create', name: 'Coverage', side: 'aff' }
    ])
    // "Topicality" only names the position, and the "1NC" heading is structure.
    expect(assigned[0].section.items.map((i) => (i.kind === 'card' ? i.tag : i.text))).toEqual([
      '‘NHI’ is multipayer, NOT single-payer.',
      'Vote neg for PRECISION.'
    ])
    expect(assigned[2].section.items.map((i) => (i.kind === 'card' ? i.tag : i.text))).toEqual([
      'Turn',
      'Single payer collapses hospitals.',
      'AT: Impact – Taiwan',
      'No Taiwan war.'
    ])
  })
})

describe('fallbackAssignments', () => {
  it('splits by blocks, names "1NC" blocks from the line under them, and groups case blocks per advantage', () => {
    const assigned = fallbackAssignments(glenbrooks, round, '1NC')
    expect(assigned.map((x) => [x.section.title, x.target])).toEqual([
      ['Topicality', { kind: 'create', name: 'Topicality', side: 'neg' }],
      ['Courts CP', { kind: 'existing', flowId: 'courts' }],
      ['Adv – Resiliency', { kind: 'existing', flowId: 'adv1' }],
      ['Adv – Coverage', { kind: 'existing', flowId: 'adv2' }]
    ])
    expect(assigned[2].section.items.map((i) => (i.kind === 'card' ? i.tag : i.text))).toEqual([
      'Turn',
      'Single payer collapses hospitals.',
      'AT: Impact – Taiwan',
      'No Taiwan war.'
    ])
  })

  it('names a position from its first tag when nothing labels it', () => {
    const assigned = fallbackAssignments([card('Bill passes now with a narrow margin'), card('Plan drains capital')], [], '1NC')
    expect(assigned).toHaveLength(1)
    expect(assigned[0].section.title).toBe('Bill passes now with')
  })
})
