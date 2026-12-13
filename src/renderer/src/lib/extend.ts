import { speechSide, type CellSource, type Row, type Speech } from './flows'
import { trim, type Range } from './grid'

/** Everything one cell holds in one speech column: its text and the marks that travel with it. */
export interface Cell {
  text?: string
  src?: CellSource
  hl?: true
  ext?: true
}

const readCell = (row: Row | undefined, s: Speech): Cell => ({
  text: row?.[s],
  src: row?.src?.[s],
  hl: row?.hl?.[s],
  ext: row?.ext?.[s]
})

/** A copy of `row` with the `s` column replaced by `cell`. Empty marks are dropped, not left as `{}`. */
export function writeCell(row: Row, s: Speech, cell: Cell): Row {
  const next: Row = { ...row }
  if (cell.text) next[s] = cell.text
  else delete next[s]
  for (const key of ['src', 'hl', 'ext'] as const) {
    const map: Record<string, unknown> = { ...next[key] }
    if (cell[key] && (key === 'hl' || cell.text)) map[s] = cell[key]
    else delete map[s]
    if (Object.keys(map).length) (next as Record<string, unknown>)[key] = map
    else delete next[key]
  }
  return next
}

/**
 * The column of the same team's next speech that comes after the other team has spoken, or
 * -1 if there isn't one. The 2NC and 1NR are given back to back as one block, so an
 * argument from the 2NC is next extended in the 2NR, not the 1NR.
 */
export function nextSameSide(speeches: Speech[], c: number): number {
  const side = speechSide(speeches[c])
  const answered = speeches.findIndex((s, i) => i > c && speechSide(s) !== side)
  if (answered < 0) return -1
  return speeches.findIndex((s, i) => i > answered && speechSide(s) === side)
}

/**
 * Push one column's cells at row `at` and below down by `n`, leaving the other columns
 * where they are, so `n` blank cells open up at `at` in that column alone.
 */
export function shiftColumnDown(rows: Row[], s: Speech, at: number, n: number): Row[] {
  if (at >= rows.length) return rows
  const moved = rows.slice(at).map((row) => readCell(row, s))
  const next = [...rows]
  while (next.length < rows.length + n) next.push({})
  for (let r = at; r < next.length; r++) next[r] = writeCell(next[r], s, moved[r - at - n] ?? {})
  return trim(next)
}

export type ExtendResult = { ok: true; rows: Row[]; target: Range } | { ok: false; error: string }

/**
 * Cmd+E: carry the selected arguments forward into the same team's next speech, on the
 * same rows, marked as extensions. The selection must sit in one column; blank rows at
 * either end of it are ignored. Nothing in the target column is overwritten: if any of
 * those rows are taken, that column alone shifts down to make room. Cards stay linked to
 * CardMirror and highlights come along.
 */
export function extendRange(rows: Row[], speeches: Speech[], g: Range): ExtendResult {
  if (g.c0 !== g.c1) return { ok: false, error: 'Select cells in one speech to extend them.' }
  const from = speeches[g.c0]
  const tc = nextSameSide(speeches, g.c0)
  if (tc < 0) return { ok: false, error: `The ${from} is the ${speechSide(from)}'s last speech, so there's nowhere to extend it.` }

  let r0 = g.r0
  let r1 = Math.min(g.r1, rows.length - 1)
  while (r0 <= r1 && !rows[r0]?.[from]) r0++
  while (r1 >= r0 && !rows[r1]?.[from]) r1--
  if (r0 > r1) return { ok: false, error: "There's no argument here to extend." }

  const to = speeches[tc]
  const n = r1 - r0 + 1
  const taken = rows.slice(r0, r1 + 1).some((row) => row[to])
  const next = taken ? [...shiftColumnDown(rows, to, r0, n)] : [...rows]
  while (next.length <= r1) next.push({})
  for (let r = r0; r <= r1; r++) {
    const cell = readCell(rows[r], from)
    next[r] = writeCell(next[r], to, { ...cell, ext: cell.text ? true : undefined })
  }
  return { ok: true, rows: trim(next), target: { r0, r1, c0: tc, c1: tc } }
}
