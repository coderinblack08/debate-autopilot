import { describe, expect, it } from 'vitest'
import { ebbColumns, importEbb } from './ebb'
import { importedName, importFlowFile, isImportable } from '.'

/** A policy round as ebb 1.9 saves it (built to match its `serializeFlow`). */
const round = {
  id: 'round_mg1x2k9a_8h3jd',
  createdAt: 1760000000000,
  updatedAt: 1760004200000,
  event: 'policy',
  firstSide: 'aff',
  scouting: {
    aff: { first: { first: 'Ana', last: 'Lee' }, second: { first: 'Ben', last: 'Ortiz' } },
    neg: { first: { first: 'Cy', last: 'Park' }, second: { first: 'Dee', last: 'Shah' } },
    affSchool: 'Lexington',
    negSchool: 'Glenbrook North',
    tournament: 'Harvard',
    round: 'Round 2',
    decision: { vote: 'neg', rfd: '2NR on the DA outweighs.' }
  },
  sheets: [
    {
      id: 'sheet_c',
      title: 'Politics DA',
      group: 'neg',
      order: 1,
      kind: 'flow',
      data: [
        ['Uniqueness - bill passes', 'Non-unique: bill dead', 'Ext Kim 24', null, 'Bill passes now', null],
        ['Link - plan costs PC', 'No link', null, null, null, null],
        [null, null, null, null, null, null]
      ],
      meta: { '0,0': { bold: true, highlight: true }, '1,1': { kicked: true } }
    },
    {
      id: 'sheet_a',
      title: 'CX',
      group: 'aff',
      order: -1,
      kind: 'cx',
      data: [['Solvency advocate?', 'Smith 24', null, null, null, null, null, null]],
      meta: {}
    },
    {
      id: 'sheet_b',
      title: '1.',
      group: 'aff',
      order: 0,
      kind: 'flow',
      data: [
        ['Adv 1 - Warming', 'No warming impact', 'Extend Hansen 23', 'Block answers', 'Dropped', '', 'Vote aff'],
        ['Hansen 23 - 2C by 2040', 'Alt cause: China', 'Plan solves China', null, null, null, null]
      ],
      meta: { '0,0': { bold: true }, '1,0': { card: true }, '1,1': { highlight: true } }
    }
  ]
}

const file = (body: unknown) => JSON.stringify(body, null, 2) + '\n'

function imported(text: string) {
  const result = importEbb(text)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

describe('ebbColumns', () => {
  it('derives policy columns from the side’s first speech, with the block in the 2NC column', () => {
    expect(ebbColumns('policy', 'aff', 'aff')).toEqual(['1AC', '1NC', '2AC', '2NC', '1AR', '2NR', '2AR'])
    expect(ebbColumns('policy', 'aff', 'neg')).toEqual(['1NC', '2AC', '2NC', '1AR', '2NR', '2AR'])
    expect(ebbColumns('policy', 'aff', 'neg', '2ac')).toEqual(['2AC', '2NC', '1AR', '2NR', '2AR'])
  })

  it('derives LD columns', () => {
    expect(ebbColumns('ld', 'aff', 'aff')).toEqual(['1AC', '1NC', '1AR', '2NR', '2AR'])
    expect(ebbColumns('ld', 'aff', 'neg')).toEqual(['1NC', '1AR', '2NR', '2AR'])
  })
})

describe('importEbb', () => {
  it('imports flow sheets in ebb’s order, leaving out cross-ex', () => {
    const doc = imported(file({ version: 3, round }))
    expect(doc.sheets.map((s) => [s.name, s.side])).toEqual([
      ['1.', 'aff'],
      ['Politics DA', 'neg']
    ])
    expect(doc.activeSheet).toBe(doc.sheets[0].id)
  })

  it('puts each cell under its speech and keeps highlights', () => {
    const [aff, neg] = imported(file({ version: 3, round })).sheets
    expect(aff.rows).toEqual([
      {
        '1AC': 'Adv 1 - Warming',
        '1NC': 'No warming impact',
        '2AC': 'Extend Hansen 23',
        '2NC': 'Block answers',
        '1AR': 'Dropped',
        '2AR': 'Vote aff'
      },
      { '1AC': 'Hansen 23 - 2C by 2040', '1NC': 'Alt cause: China', '2AC': 'Plan solves China', hl: { '1NC': true } }
    ])
    // Neg sheets start at the 1NC, so column 4 is the 2NR; the trailing empty row is gone.
    expect(neg.rows).toEqual([
      {
        '1NC': 'Uniqueness - bill passes',
        '2AC': 'Non-unique: bill dead',
        '2NC': 'Ext Kim 24',
        '2NR': 'Bill passes now',
        hl: { '1NC': true }
      },
      { '1NC': 'Link - plan costs PC', '2AC': 'No link' }
    ])
  })

  it('reads a round from before ebb stored the event as policy', () => {
    const { event: _, firstSide: __, ...legacy } = round
    expect(imported(file({ version: 3, round: legacy })).sheets).toHaveLength(2)
  })

  it('imports every round in a backup, naming sheets after their round', () => {
    const other = { ...round, scouting: { ...round.scouting, tournament: 'Glenbrooks', round: 'Octas' } }
    const doc = imported(file({ version: 3, kind: 'backup', rounds: [round, other] }))
    expect(doc.sheets.map((s) => s.name)).toEqual([
      'Harvard Round 2 · 1.',
      'Harvard Round 2 · Politics DA',
      'Glenbrooks Octas · 1.',
      'Glenbrooks Octas · Politics DA'
    ])
  })

  it('explains what it can’t import', () => {
    expect(importEbb('{ not json')).toEqual({ ok: false, error: "This isn't an ebb flow (it isn't valid JSON)." })
    expect(importEbb(file({ format: 'something else' })).ok).toBe(false)
    expect(importEbb(file({ version: 4, round }))).toMatchObject({ error: expect.stringContaining('newer version') })
    expect(importEbb(file({ version: 2, round }))).toMatchObject({ error: expect.stringContaining('old ebb format') })
    expect(importEbb(file({ version: 3, round: { ...round, event: 'pf' } }))).toMatchObject({
      error: 'This is a Public Forum round. Only policy and LD flows can be imported.'
    })
    expect(importEbb(file({ version: 3, round: { ...round, sheets: [round.sheets[1]] } }))).toMatchObject({
      error: "This ebb file doesn't have any flows in it."
    })
  })
})

describe('importFlowFile', () => {
  it('picks the converter by extension', () => {
    const bytes = new TextEncoder().encode(file({ version: 3, round }))
    expect(importFlowFile('Harvard R2.ebb', bytes).ok).toBe(true)
    expect(importFlowFile('notes.txt', bytes)).toMatchObject({ ok: false })
    expect(isImportable('/Users/me/Flows/round.XLSX')).toBe(true)
    expect(isImportable('round.flow')).toBe(false)
    expect(importedName('/Users/me/Flows/harvard-r2.ebb')).toBe('harvard-r2')
  })
})
