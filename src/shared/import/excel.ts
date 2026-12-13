/**
 * Excel flows: a workbook with one worksheet per flow, speeches across the columns and
 * arguments down the rows. That covers hand-made templates and ebb's own .xlsx export (an
 * Info sheet, maybe an RFD sheet and a CX sheet, then one sheet per flow with the speeches
 * in the first row). SheetJS reads .xlsx, .xls, .ods and .csv alike.
 */
import { read, utils, type CellObject, type WorkSheet } from 'xlsx'
import type { Flow, Row, Side, Speech } from '../../renderer/src/lib/flows'
import type { DocResult, FlowDocument } from '../document'
import { highlight, newSheet, putCell, sideOfFirstSpeech, speechFromLabel } from './common'

/** How far down to look for the row of speech names; templates often put a title above it. */
const HEADER_SEARCH_ROWS = 6

/**
 * Column order for a sheet with no speech names in it. Excel templates give the block one
 * column, like ebb, so the 1AR is the fifth column on the aff and the fourth on the neg.
 */
const POSITIONAL: Record<Side, Speech[]> = {
  aff: ['1AC', '1NC', '2AC', '2NC', '1AR', '2NR', '2AR'],
  neg: ['1NC', '2AC', '2NC', '1AR', '2NR', '2AR']
}

export function importExcel(bytes: Uint8Array): DocResult<FlowDocument> {
  let book
  try {
    book = read(bytes, { type: 'array', cellStyles: true })
  } catch {
    return { ok: false, error: "Couldn't read this spreadsheet. It may be damaged or password-protected." }
  }

  const grids = book.SheetNames.map((name) => ({ name, grid: readGrid(book.Sheets[name]) }))
  const withHeaders = grids.map(({ name, grid }) => ({ name, grid, header: findHeader(grid) }))

  let sheets: Flow[]
  if (withHeaders.some((s) => s.header)) {
    // Some sheets name their speeches, so sheets that don't (Info, RFD, notes) aren't flows.
    sheets = withHeaders.flatMap(({ name, grid, header }) => (header ? [toFlow(name, grid, header)] : []))
  } else {
    // No speech names anywhere: assume every non-empty sheet is a flow in the usual column order.
    sheets = grids
      .filter(({ name, grid }) => grid.length > 0 && !/^(info|rfd|notes?|cx|cross[- ]?ex)/i.test(name.trim()))
      .map(({ name, grid }) => {
        const side = guessSide(name)
        const columns = new Map(POSITIONAL[side].map((speech, col) => [col, speech]))
        return toFlow(name, grid, { row: -1, columns })
      })
  }

  if (sheets.length === 0) return { ok: false, error: "This spreadsheet doesn't have any flows in it." }
  return { ok: true, value: { sheets, activeSheet: sheets[0].id } }
}

interface Cell {
  text: string
  filled: boolean
}

/** The sheet as a dense grid from A1, so row and column indices are the spreadsheet's own. */
function readGrid(ws: WorkSheet | undefined): (Cell | null)[][] {
  if (!ws?.['!ref']) return []
  const range = utils.decode_range(ws['!ref'])
  const grid: (Cell | null)[][] = []
  for (let r = 0; r <= range.e.r; r++) {
    const row: (Cell | null)[] = []
    for (let c = 0; c <= range.e.c; c++) {
      const cell = ws[utils.encode_cell({ r, c })] as CellObject | undefined
      row.push(cell ? { text: cellText(cell), filled: isFilled(cell) } : null)
    }
    grid.push(row)
  }
  while (grid.length && grid[grid.length - 1].every((c) => !c?.text && !c?.filled)) grid.pop()
  return grid
}

function cellText(cell: CellObject): string {
  if (cell.t === 'z' || cell.t === 'e') return ''
  const text = cell.t === 's' ? String(cell.v ?? '') : (cell.w ?? (cell.v === undefined ? '' : String(cell.v)))
  // SheetJS reads any file it can't place as plain text, so a binary file mislabeled as a
  // spreadsheet would otherwise come through as a flow of control characters.
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

/** A solid fill that isn't white: how both ebb's export and people in Excel mark a highlighted cell. */
function isFilled(cell: CellObject): boolean {
  const s = cell.s as { patternType?: string; fgColor?: { rgb?: string; theme?: number } } | undefined
  if (s?.patternType !== 'solid' || !s.fgColor) return false
  const { rgb, theme } = s.fgColor
  if (rgb) return !/^(FF)?FFFFFF$/i.test(rgb)
  // Theme color 0 is the background (white in every stock theme).
  return theme !== undefined && theme !== 0
}

interface Header {
  /** The header row's index, or -1 when the sheet has none and data starts at the top. */
  row: number
  columns: Map<number, Speech>
}

/** The first row near the top naming at least two speeches, and which column holds which. */
function findHeader(grid: (Cell | null)[][]): Header | null {
  for (let r = 0; r < Math.min(grid.length, HEADER_SEARCH_ROWS); r++) {
    const columns = new Map<number, Speech>()
    grid[r].forEach((cell, c) => {
      const speech = cell && speechFromLabel(cell.text)
      if (speech) columns.set(c, speech)
    })
    if (columns.size >= 2) return { row: r, columns }
  }
  return null
}

function toFlow(name: string, grid: (Cell | null)[][], header: Header): Flow {
  const speeches = [...header.columns.values()]
  const side = speeches.includes('1AC') ? 'aff' : sideOfFirstSpeech(speeches[0] ?? '1NC')
  const rows: Row[] = grid.slice(header.row + 1).map((cells) => {
    const row: Row = {}
    header.columns.forEach((speech, c) => {
      const cell = cells[c]
      if (!cell) return
      putCell(row, speech, cell.text)
      if (cell.filled) highlight(row, speech)
    })
    return row
  })
  return newSheet(name, side, rows)
}

/** For a sheet without speech names: is it the aff case or an off-case position? */
function guessSide(name: string): Side {
  return /\b(aff|case|adv|advantages?|plan|1ac)\b/i.test(name) ? 'aff' : 'neg'
}
