import { SPEECHES, type CellSource, type Row, type Speech } from './flows'

export interface Pos {
  r: number
  c: number
}

/** Inclusive rectangle of cells. */
export interface Range {
  r0: number
  c0: number
  r1: number
  c1: number
}

export interface CellChange {
  r: number
  c: number
  value: string
  /** Provenance to stamp on the cell, or null to unlink it. Omit to leave whatever link it has. */
  src?: CellSource | null
  /** Mark the cell as an extension (true) or not (false). Omit to leave the mark as it is. */
  ext?: boolean
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi)

export const rangeOf = (a: Pos, b: Pos): Range => ({
  r0: Math.min(a.r, b.r),
  r1: Math.max(a.r, b.r),
  c0: Math.min(a.c, b.c),
  c1: Math.max(a.c, b.c)
})

export const getCell = (rows: Row[], speeches: Speech[], r: number, c: number) =>
  rows[r]?.[speeches[c]] ?? ''

export const getSource = (rows: Row[], speeches: Speech[], r: number, c: number) =>
  rows[r]?.src?.[speeches[c]]

export const isHighlighted = (rows: Row[], speeches: Speech[], r: number, c: number) =>
  !!rows[r]?.hl?.[speeches[c]]

export const isExtended = (rows: Row[], speeches: Speech[], r: number, c: number) =>
  !!rows[r]?.ext?.[speeches[c]]

/** A change for every cell in the range, writing what `value` returns for it. */
export function rangeChanges(g: Range, value: (r: number, c: number) => string): CellChange[] {
  const out: CellChange[] = []
  for (let r = g.r0; r <= g.r1; r++) for (let c = g.c0; c <= g.c1; c++) out.push({ r, c, value: value(r, c) })
  return out
}

/** The range's cell values, row by row. */
export function rangeValues(g: Range, get: (r: number, c: number) => string): string[][] {
  return Array.from({ length: g.r1 - g.r0 + 1 }, (_, i) =>
    Array.from({ length: g.c1 - g.c0 + 1 }, (_, j) => get(g.r0 + i, g.c0 + j))
  )
}

/** A row's per-cell maps: links, highlights and extension marks. */
type CellMarks = 'src' | 'hl' | 'ext'

/** Drop a speech's entry from one of a row's per-cell maps, and the map once it's empty. Mutates `row`. */
export function dropMark(row: Row, key: CellMarks, speech: Speech): void {
  const map = row[key]
  if (!map?.[speech]) return
  const { [speech]: _dropped, ...rest } = map
  if (Object.keys(rest).length) (row as Record<CellMarks, object>)[key] = rest
  else delete row[key]
}

// A highlighted blank cell still counts as used, so its row isn't trimmed away.
const isEmptyRow = (row: Row) => SPEECHES.every((s) => !row[s]) && !row.hl

/** Drop trailing empty rows so `rows.length` always means "last used row + 1". */
export function trim(rows: Row[]): Row[] {
  let n = rows.length
  while (n > 0 && isEmptyRow(rows[n - 1])) n--
  return n === rows.length ? rows : rows.slice(0, n)
}

/** Apply cell writes in order. Returns the same array when nothing actually changed. */
export function applyChanges(rows: Row[], speeches: Speech[], changes: CellChange[]): Row[] {
  const next = [...rows]
  let changed = false
  for (const { r, c, value, src, ext } of changes) {
    if (getCell(next, speeches, r, c) === value && src === undefined && (ext === undefined || isExtended(next, speeches, r, c) === ext)) continue
    changed = true
    while (next.length <= r) next.push({})
    const row = { ...next[r] }
    const speech = speeches[c]
    if (value) row[speech] = value
    else delete row[speech]
    // A link asserts where the text came from: emptying the cell drops it, editing keeps it.
    if (value && src) row.src = { ...row.src, [speech]: src }
    else if (!value || src === null) dropMark(row, 'src', speech)
    if (value && ext) row.ext = { ...row.ext, [speech]: true }
    else if (!value || ext === false) dropMark(row, 'ext', speech)
    next[r] = row
  }
  return changed ? trim(next) : rows
}

/**
 * Cells sent from CardMirror are read-only: a user edit can remove one (clear it, which
 * drops its link) but never write text into it. Drops every change that would. Changes
 * are walked in order, so a cut that clears a card and then pastes into the same spot
 * isn't blocked by the card it just moved.
 */
export function guardCards(rows: Row[], speeches: Speech[], changes: CellChange[]): CellChange[] {
  const linked = new Map<string, boolean>()
  const isLinked = (r: number, c: number) => linked.get(`${r},${c}`) ?? !!getSource(rows, speeches, r, c)
  return changes.filter((ch) => {
    if (ch.value && isLinked(ch.r, ch.c)) return false
    linked.set(`${ch.r},${ch.c}`, !!(ch.value && ch.src))
    return true
  })
}

/**
 * Cmd+H: highlight every cell in the range, or, if they're all highlighted already, clear
 * them, the way a toolbar toggle behaves over a mixed selection.
 */
export function toggleHighlight(rows: Row[], speeches: Speech[], g: Range): Row[] {
  let all = true
  for (let r = g.r0; r <= g.r1 && all; r++)
    for (let c = g.c0; c <= g.c1 && all; c++) all = isHighlighted(rows, speeches, r, c)
  const on = !all
  const next = [...rows]
  for (let r = g.r0; r <= g.r1; r++) {
    if (!on && !next[r]?.hl) continue
    while (next.length <= r) next.push({})
    const row = { ...next[r] }
    const hl = { ...row.hl }
    for (let c = g.c0; c <= g.c1; c++) {
      if (on) hl[speeches[c]] = true
      else delete hl[speeches[c]]
    }
    if (Object.keys(hl).length) row.hl = hl
    else delete row.hl
    next[r] = row
  }
  return trim(next)
}

export function insertRows(rows: Row[], at: number, count: number): Row[] {
  if (at >= rows.length) return rows // inserting into the blank tail changes nothing
  const blanks = Array.from({ length: count }, () => ({}))
  return [...rows.slice(0, at), ...blanks, ...rows.slice(at)]
}

export function deleteRows(rows: Row[], r0: number, r1: number): Row[] {
  if (r0 >= rows.length) return rows
  return trim([...rows.slice(0, r0), ...rows.slice(r1 + 1)])
}

/**
 * Excel's Cmd+Arrow: inside a block of filled cells, jump to the block's last cell;
 * otherwise jump to the next filled cell, or the sheet edge if there isn't one.
 */
export function jump(
  filled: (r: number, c: number) => boolean,
  from: Pos,
  dr: number,
  dc: number,
  maxR: number,
  maxC: number
): Pos {
  const inBounds = (r: number, c: number) => r >= 0 && r <= maxR && c >= 0 && c <= maxC
  let { r, c } = from
  if (!inBounds(r + dr, c + dc)) return from
  if (filled(r, c) && filled(r + dr, c + dc)) {
    while (inBounds(r + dr, c + dc) && filled(r + dr, c + dc)) {
      r += dr
      c += dc
    }
  } else {
    r += dr
    c += dc
    while (inBounds(r + dr, c + dc) && !filled(r, c)) {
      r += dr
      c += dc
    }
  }
  return { r, c }
}

/** Tab-separated values, the format Excel/Sheets put on the clipboard. */
export function toTSV(grid: string[][]): string {
  return grid
    .map((row) => row.map((v) => (/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join('\t'))
    .join('\n')
}

export function parseTSV(input: string): string[][] {
  let text = input.replace(/\r\n?/g, '\n')
  if (text.endsWith('\n')) text = text.slice(0, -1)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === '\t') {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  row.push(field)
  rows.push(row)
  return rows
}
