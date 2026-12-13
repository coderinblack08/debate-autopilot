import { describe, expect, it } from 'vitest'
import { buildExportSection } from './blockMatching'
import { collapseBlockRows, expandBlockRows, findExpandedBlock, isBlockHeaderExpandable } from './expandBlock'
import { extendCardAction } from './extendCard'
import { speechesFor, type BlockItem, type CellSource, type Flow, type Row } from './flows'
import { getCell, getSource } from './grid'

const speeches = speechesFor('neg') // ['1NC', '2AC', '2NC', '1NR', '1AR', '2NR', '2AR']
const c2NC = speeches.indexOf('2NC')

const blockItems: BlockItem[] = [
  { text: '1. Perm severs the plan' },
  {
    text: 'Perm links to politics\nSmith 25',
    cites: [1],
    card: {
      body: 'The permutation inevitably links to politics in Congress.',
      highlighted: 'permutation links to politics'
    }
  },
  {
    text: 'Intrinsicness is a voter\nJones 24',
    cites: [1],
    card: {
      body: 'Intrinsic permutations skew neg ground irreparably.'
    }
  }
]

const headerSource: CellSource = {
  token: 'docx:/blocks/cp.docx#0',
  title: 'CP Blocks',
  heading: true,
  block: { path: '/blocks/cp.docx', index: 0, heading: 'AT: Perm Do Both' }
}

const initialRows = (): Row[] => [
  { '1NC': 'Advantage CP', '2AC': 'Perm do both', '2NC': 'AT: Perm Do Both', src: { '2NC': headerSource } },
  { '2AC': 'Condo bad', '2NC': 'AT: Condo', src: { '2NC': { token: 'docx:/blocks/cp.docx#1', heading: true } } }
]

describe('expandBlockRows & collapseBlockRows', () => {
  it('inserts new rows below the block header so lower rows stay aligned across columns', () => {
    const expanded = expandBlockRows(initialRows(), speeches, { r: 0, c: c2NC }, blockItems, {
      groupId: 'grp-1',
      docPath: '/blocks/cp.docx'
    })!
    expect(expanded).toHaveLength(5)
    // Header at row 0 is marked expanded
    expect(expanded[0]['2NC']).toBe('AT: Perm Do Both')
    expect(expanded[0].src?.['2NC']?.expandedBlockId).toBe('grp-1')
    // Inserted rows at 1, 2, 3 hold only the expanded items
    expect(expanded[1]['2NC']).toBe('1. Perm severs the plan')
    expect(expanded[1]['2AC']).toBeUndefined()
    expect(expanded[1].src?.['2NC']?.parentBlockId).toBe('grp-1')
    expect(expanded[1].src?.['2NC']?.docPath).toBe('/blocks/cp.docx')
    expect(expanded[2]['2NC']).toBe('Perm links to politics\nSmith 25')
    expect(expanded[2].src?.['2NC']?.cites).toEqual([1])
    expect(expanded[2].src?.['2NC']?.card?.highlighted).toBe('permutation links to politics')
    expect(expanded[3]['2NC']).toBe('Intrinsicness is a voter\nJones 24')
    // Lower row shifted down intact across both 2AC and 2NC
    expect(expanded[4]['2AC']).toBe('Condo bad')
    expect(expanded[4]['2NC']).toBe('AT: Condo')
  })

  it('lets Cmd+E extend expanded card cells while ignoring the header and analytics', () => {
    const expanded = expandBlockRows(initialRows(), speeches, { r: 0, c: c2NC }, blockItems, {
      groupId: 'grp-1',
      docPath: '/blocks/cp.docx'
    })!

    // Header: ignored
    expect(
      extendCardAction(getCell(expanded, speeches, 0, c2NC), getSource(expanded, speeches, 0, c2NC), false)
    ).toEqual({ kind: 'ignore' })
    // Analytic child: ignored
    expect(
      extendCardAction(getCell(expanded, speeches, 1, c2NC), getSource(expanded, speeches, 1, c2NC), false)
    ).toEqual({ kind: 'ignore' })
    // Card child: extends with tag, cite, body, and highlighted
    expect(
      extendCardAction(getCell(expanded, speeches, 2, c2NC), getSource(expanded, speeches, 2, c2NC), false)
    ).toEqual({
      kind: 'extend',
      request: {
        tag: 'Perm links to politics',
        cite: 'Smith 25',
        body: 'The permutation inevitably links to politics in Congress.',
        highlighted: 'permutation links to politics'
      }
    })
  })

  it('collapses back to the original rows from the header or any expanded child cell', () => {
    const expanded = expandBlockRows(initialRows(), speeches, { r: 0, c: c2NC }, blockItems, {
      groupId: 'grp-1'
    })!

    for (const focusRow of [0, 1, 2, 3]) {
      const collapsed = collapseBlockRows(expanded, speeches, { r: focusRow, c: c2NC })!
      expect(collapsed.headerRow).toBe(0)
      expect(collapsed.rows).toHaveLength(2)
      expect(collapsed.rows[0]['2NC']).toBe('AT: Perm Do Both')
      expect(collapsed.rows[0].src?.['2NC']?.expandedBlockId).toBeUndefined()
      expect(collapsed.rows[0].src?.['2NC']?.block).toEqual(headerSource.block)
      expect(collapsed.rows[1]['2AC']).toBe('Condo bad')
      expect(collapsed.rows[1]['2NC']).toBe('AT: Condo')
    }
  })

  it('keeps a child row when the debater wrote or highlighted in another column, clearing only the block cell', () => {
    const expanded = expandBlockRows(initialRows(), speeches, { r: 0, c: c2NC }, blockItems, {
      groupId: 'grp-1'
    })!
    // Debater writes a 1AR response next to Smith 25 (row 2) and highlights 1AR on row 3
    expanded[2] = { ...expanded[2], '1AR': 'No link - bipartisan' }
    expanded[3] = { ...expanded[3], hl: { '1AR': true } }

    const collapsed = collapseBlockRows(expanded, speeches, { r: 2, c: c2NC })!
    expect(collapsed.headerRow).toBe(0)
    // Row 1 deleted; rows 2 and 3 kept with 2NC cleared; row 4 shifted up to index 3
    expect(collapsed.rows).toHaveLength(4)
    expect(collapsed.rows[0]['2NC']).toBe('AT: Perm Do Both')
    expect(collapsed.rows[1]).toEqual({ '1AR': 'No link - bipartisan' })
    expect(collapsed.rows[2]).toEqual({ hl: { '1AR': true } })
    expect(collapsed.rows[3]['2AC']).toBe('Condo bad')
    expect(collapsed.rows[3]['2NC']).toBe('AT: Condo')
  })

  it('finds an expanded block from any cell in the group and ignores other columns', () => {
    const expanded = expandBlockRows(initialRows(), speeches, { r: 0, c: c2NC }, blockItems, {
      groupId: 'grp-1'
    })!
    expect(findExpandedBlock(expanded, speeches, { r: 2, c: c2NC })).toEqual({
      groupId: 'grp-1',
      headerRow: 0,
      childRows: [1, 2, 3]
    })
    expect(findExpandedBlock(expanded, speeches, { r: 0, c: 0 })).toBeNull()
  })

  it('does not duplicate an expanded .docx block when exporting the speech', () => {
    const expanded = expandBlockRows(initialRows(), speeches, { r: 0, c: c2NC }, blockItems, {
      groupId: 'grp-1',
      docPath: '/blocks/cp.docx'
    })!
    const flow: Flow = {
      id: 'f1',
      name: 'Advantage CP',
      side: 'neg',
      rows: expanded,
      attachment: { path: '/blocks/cp.docx', name: 'CP Blocks' }
    }
    const section = buildExportSection(flow, '2NC')
    expect(section.items).toHaveLength(2)
    expect(section.items[0]).toEqual({
      kind: 'block',
      docPath: '/blocks/cp.docx',
      blockIndex: 0,
      heading: 'AT: Perm Do Both'
    })
    expect(section.items[1]).toMatchObject({ kind: 'cardmirror', text: 'AT: Condo' })
  })

  it('identifies expandable block headers accurately', () => {
    expect(isBlockHeaderExpandable(headerSource, false)).toBe(true)
    expect(isBlockHeaderExpandable({ token: 'cm', heading: true, blockItems }, false)).toBe(true)
    expect(isBlockHeaderExpandable({ token: 'cm', heading: true }, true)).toBe(true)
    expect(isBlockHeaderExpandable({ token: 'cm', heading: true }, false)).toBe(false)
    expect(isBlockHeaderExpandable({ token: 'cm', card: { body: 'evidence' } }, true)).toBe(false)
    expect(isBlockHeaderExpandable(undefined, true)).toBe(false)
  })
})
