import type { Flow, Row, Side, Speech } from '../../renderer/src/lib/flows'

/**
 * Read a column header as one of our speeches. Debaters label columns every which way
 * ("2NC", "2NC/1NR", "Block", "Neg Block", "1AC - Kim"), so this takes the first speech
 * token in the label. The block (2NC and 1NR given back to back) lands in the 2NC column,
 * since that's where the neg starts answering. Cross-ex columns ("1AC CX") aren't speeches.
 */
export function speechFromLabel(label: string): Speech | null {
  const text = label.toUpperCase()
  if (text.length > 24 || /\bCX\b|CROSS/.test(text)) return null
  const m = text.match(/\b(1AC|1NC|2AC|2NC|1NR|1AR|2NR|2AR|BLOCK)\b/)
  if (!m) return null
  return m[1] === 'BLOCK' ? '2NC' : (m[1] as Speech)
}

/** The side whose flow starts with this speech: a sheet whose first column is the 1AC is the aff's. */
export function sideOfFirstSpeech(speech: Speech): Side {
  return speech === '1AC' ? 'aff' : 'neg'
}

/** Drop empty rows at the bottom. Blank rows in the middle stay, since they keep answers lined up. */
export function trimRows(rows: Row[]): Row[] {
  let end = rows.length
  while (end > 0 && isEmptyRow(rows[end - 1])) end--
  return rows.slice(0, end)
}

function isEmptyRow(row: Row): boolean {
  return Object.entries(row).every(([key, value]) => key === 'src' || key === 'hl' || !value)
}

/** Add text to a cell, stacking it under anything already there (two source columns mapped to one speech). */
export function putCell(row: Row, speech: Speech, text: string) {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  if (!clean) return
  row[speech] = row[speech] ? `${row[speech]}\n${clean}` : clean
}

export function highlight(row: Row, speech: Speech) {
  row.hl = { ...row.hl, [speech]: true }
}

export function newSheet(name: string, side: Side, rows: Row[]): Flow {
  return { id: crypto.randomUUID(), name: name.trim() || (side === 'aff' ? 'Aff' : 'Off'), side, rows: trimRows(rows) }
}
