import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { utils, write } from 'xlsx'
import { importExcel } from './excel'
import { speechFromLabel } from './common'

/** An .xlsx file's bytes, one worksheet per entry. */
function workbook(sheets: Record<string, (string | number | null)[][]>): Uint8Array {
  const book = utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) utils.book_append_sheet(book, utils.aoa_to_sheet(rows), name)
  return new Uint8Array(write(book, { type: 'array', bookType: 'xlsx' }))
}

function imported(bytes: Uint8Array) {
  const result = importExcel(bytes)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

describe('speechFromLabel', () => {
  it('reads the ways people label speech columns', () => {
    expect(speechFromLabel('1AC')).toBe('1AC')
    expect(speechFromLabel(' 2nc ')).toBe('2NC')
    expect(speechFromLabel('2NC/1NR')).toBe('2NC')
    expect(speechFromLabel('Block')).toBe('2NC')
    expect(speechFromLabel('Neg Block')).toBe('2NC')
    expect(speechFromLabel('1AR - Kim')).toBe('1AR')
  })

  it('ignores cross-ex columns and ordinary text', () => {
    expect(speechFromLabel('1AC CX')).toBeNull()
    expect(speechFromLabel('Cross-ex of the 1NC')).toBeNull()
    expect(speechFromLabel('Uniqueness')).toBeNull()
    expect(speechFromLabel('the 1AC says warming is real and the 1NC drops it')).toBeNull()
  })
})

describe('importExcel', () => {
  it('reads one flow per sheet, mapping columns by their speech headers', () => {
    const doc = imported(
      workbook({
        Case: [
          ['1AC', '1NC', '2AC', '2NC/1NR', '1AR', '2NR', '2AR'],
          ['Adv 1: warming', 'No impact', 'Extend', null, 'Dropped'],
          [],
          ['Solvency', null, null, null, null, null, 'Vote aff'],
          [],
          []
        ],
        'Spending DA': [
          ['1NC', '2AC', 'Block', '1AR', '2NR', '2AR'],
          ['Uniqueness', 'Non-unique', 'Extend']
        ]
      })
    )
    const [aff, neg] = doc.sheets
    expect(doc.activeSheet).toBe(aff.id)
    expect(aff).toMatchObject({ name: 'Case', side: 'aff' })
    // The blank row between arguments stays; the trailing ones go.
    expect(aff.rows).toEqual([
      { '1AC': 'Adv 1: warming', '1NC': 'No impact', '2AC': 'Extend', '1AR': 'Dropped' },
      {},
      { '1AC': 'Solvency', '2AR': 'Vote aff' }
    ])
    expect(neg).toMatchObject({ name: 'Spending DA', side: 'neg' })
    expect(neg.rows).toEqual([{ '1NC': 'Uniqueness', '2AC': 'Non-unique', '2NC': 'Extend' }])
  })

  it('skips sheets without speech headers when others have them, like ebb’s Info and CX sheets', () => {
    const doc = imported(
      workbook({
        Info: [['Tournament', 'Glenbrooks'], ['Judge', 'Smith']],
        CX: [['1AC CX', null, '1NC CX'], ['Question', 'Response', 'Question'], ['Why?', 'Because']],
        'T - Subs': [['1NC', '2AC', 'Block'], ['Interp', 'We meet']]
      })
    )
    expect(doc.sheets.map((s) => s.name)).toEqual(['T - Subs'])
  })

  it('finds a header row below a title', () => {
    const doc = imported(workbook({ Case: [['Round 3 vs Glenbrook'], [], ['1AC', '1NC', '2AC'], ['Inherency', 'Status quo solves']] }))
    expect(doc.sheets[0].rows).toEqual([{ '1AC': 'Inherency', '1NC': 'Status quo solves' }])
  })

  it('keeps line breaks and number cells as text', () => {
    const doc = imported(workbook({ Case: [['1AC', '1NC'], ['Adv 1\r\nwarming', 42]] }))
    expect(doc.sheets[0].rows).toEqual([{ '1AC': 'Adv 1\nwarming', '1NC': '42' }])
  })

  it('reads sheets with no headers positionally, guessing the side from the sheet name', () => {
    const doc = imported(
      workbook({
        'Aff case': [['Adv 1', 'No link', 'Link turn', 'Extend', 'Dropped']],
        Politics: [['Uniqueness', 'Non-unique', 'Extend', 'Dropped']]
      })
    )
    expect(doc.sheets[0]).toMatchObject({ side: 'aff' })
    expect(doc.sheets[0].rows).toEqual([{ '1AC': 'Adv 1', '1NC': 'No link', '2AC': 'Link turn', '2NC': 'Extend', '1AR': 'Dropped' }])
    expect(doc.sheets[1]).toMatchObject({ side: 'neg' })
    expect(doc.sheets[1].rows).toEqual([{ '1NC': 'Uniqueness', '2AC': 'Non-unique', '2NC': 'Extend', '1AR': 'Dropped' }])
  })

  it('carries a solid fill over as a highlight, but not a white one', () => {
    const doc = imported(new Uint8Array(readFileSync(join(__dirname, 'fixtures/highlight.xlsx'))))
    expect(doc.sheets[0].rows).toEqual([
      { '1NC': 'Uniqueness', '2AC': 'Non-unique', '2NC': 'Extend', hl: { '2AC': true } }
    ])
  })

  it('reads CSV', () => {
    const csv = new TextEncoder().encode('1NC,2AC,Block\nInterp,We meet,Extend\n')
    expect(imported(csv).sheets[0].rows).toEqual([{ '1NC': 'Interp', '2AC': 'We meet', '2NC': 'Extend' }])
  })

  it('says so when there is nothing to import', () => {
    expect(importExcel(workbook({ Sheet1: [] }))).toEqual({ ok: false, error: "This spreadsheet doesn't have any flows in it." })
    expect(importExcel(new Uint8Array([1, 2, 3])).ok).toBe(false)
  })
})
