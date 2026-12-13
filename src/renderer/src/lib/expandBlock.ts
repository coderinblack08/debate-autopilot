/**
 * Pure row transformations for expanding and collapsing debate blocks (Cmd+O).
 *
 * Expanding a block inserts one new row per item directly below the block header so every
 * card and analytic gets its own row (keeping rows below aligned across all columns).
 * Collapsing from any cell in the block removes the inserted rows that have no content in
 * other columns, and clears only this block's column on rows where the debater wrote answers
 * in another speech.
 */
import { SPEECHES, type BlockItem, type BlockRef, type CellSource, type Row, type Speech } from './flows'
import { getSource, trim, type Pos } from './grid'

/** Whether a cell's source represents a block header that can be expanded or collapsed. */
export function isBlockHeaderExpandable(source: CellSource | undefined, hasAttachment: boolean): boolean {
  if (!source) return false
  if (source.expandedBlockId) return true
  if (source.block) return true
  if (source.blockItems && source.blockItems.length > 0) return true
  if (source.heading && hasAttachment) return true
  return false
}

export interface ExpandedBlockMatch {
  groupId: string
  /** Row index of the expanded block header, or -1 if the header cell was deleted. */
  headerRow: number
  /** Row indices of every expanded child cell in the same speech column, in ascending order. */
  childRows: number[]
}

/** Find the expanded block group that contains `(at.r, at.c)`, whether focused on the header or any child. */
export function findExpandedBlock(rows: Row[], speeches: Speech[], at: Pos): ExpandedBlockMatch | null {
  const speech = speeches[at.c]
  if (!speech) return null
  const src = getSource(rows, speeches, at.r, at.c)
  const groupId = src?.expandedBlockId ?? src?.parentBlockId
  if (!groupId) return null

  let headerRow = -1
  const childRows: number[] = []
  for (let r = 0; r < rows.length; r++) {
    const cellSrc = rows[r]?.src?.[speech]
    if (!cellSrc) continue
    if (cellSrc.expandedBlockId === groupId && headerRow < 0) headerRow = r
    else if (cellSrc.parentBlockId === groupId) childRows.push(r)
  }
  return { groupId, headerRow, childRows }
}

export interface ExpandOptions {
  groupId: string
  title?: string
  /** Resolved `.docx` block reference to stamp on the header when matched via flow attachment. */
  blockRef?: BlockRef
  /** Source `.docx` path to stamp on expanded child cells so Cmd+J can open the file. */
  docPath?: string
}

/**
 * Expand the block header at `at` by inserting `items.length` new rows directly below it.
 * Returns null if `at` has no source or `items` is empty.
 */
export function expandBlockRows(
  rows: Row[],
  speeches: Speech[],
  at: Pos,
  items: readonly BlockItem[],
  opts: ExpandOptions
): Row[] | null {
  const speech = speeches[at.c]
  if (!speech || items.length === 0) return null
  const headerSrc = getSource(rows, speeches, at.r, at.c)
  if (!headerSrc) return null

  const next = [...rows]
  const headerRow = { ...next[at.r] }
  const nextHeaderSrc: CellSource = {
    ...headerSrc,
    ...(opts.blockRef ? { block: opts.blockRef } : {}),
    expandedBlockId: opts.groupId
  }
  headerRow.src = { ...headerRow.src, [speech]: nextHeaderSrc }
  next[at.r] = headerRow

  const title = opts.title ?? headerSrc.title
  const childRows: Row[] = items.map((item, i) => {
    const childSrc: CellSource = {
      token: item.token ?? `${headerSrc.token}:item:${i}`,
      ...(item.keys?.length ? { keys: item.keys } : {}),
      ...(title ? { title } : {}),
      ...(item.heading ? { heading: true } : {}),
      ...(item.cites?.length ? { cites: item.cites } : {}),
      ...(item.card ? { card: item.card } : {}),
      ...(opts.docPath ? { docPath: opts.docPath } : {}),
      parentBlockId: opts.groupId
    }
    return {
      [speech]: item.text,
      src: { [speech]: childSrc }
    }
  })

  return trim([...next.slice(0, at.r + 1), ...childRows, ...next.slice(at.r + 1)])
}

/** Whether any column other than `speech` has text or a highlight on this row. */
function hasOtherColumnContent(row: Row, speech: Speech): boolean {
  return SPEECHES.some((s) => s !== speech && (Boolean(row[s]) || Boolean(row.hl?.[s])))
}

function clearSpeechFromRow(row: Row, speech: Speech): Row {
  const next: Row = { ...row }
  delete next[speech]
  if (next.src?.[speech]) {
    const rest = { ...next.src }
    delete rest[speech]
    if (Object.keys(rest).length) next.src = rest
    else delete next.src
  }
  if (next.hl?.[speech]) {
    const rest = { ...next.hl }
    delete rest[speech]
    if (Object.keys(rest).length) next.hl = rest
    else delete next.hl
  }
  if (next.ext?.[speech]) {
    const rest = { ...next.ext }
    delete rest[speech]
    if (Object.keys(rest).length) next.ext = rest
    else delete next.ext
  }
  return next
}

/**
 * Collapse the expanded block containing `at` (header or any child cell).
 * Child rows with no content in other columns are deleted; child rows where another speech
 * column has text or highlights are preserved with only this block's cell cleared.
 */
export function collapseBlockRows(
  rows: Row[],
  speeches: Speech[],
  at: Pos
): { rows: Row[]; headerRow: number } | null {
  const speech = speeches[at.c]
  if (!speech) return null
  const found = findExpandedBlock(rows, speeches, at)
  if (!found || found.headerRow < 0 || found.childRows.length === 0) return null

  const childSet = new Set(found.childRows)
  const next: Row[] = []
  let newHeaderRow = found.headerRow

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    if (r === found.headerRow) {
      const updated: Row = { ...row }
      const src = updated.src?.[speech]
      if (src) {
        const { expandedBlockId: _dropped, ...restSrc } = src
        updated.src = { ...updated.src, [speech]: restSrc }
      }
      newHeaderRow = next.length
      next.push(updated)
    } else if (childSet.has(r)) {
      if (hasOtherColumnContent(row, speech)) {
        next.push(clearSpeechFromRow(row, speech))
      }
    } else {
      next.push(row)
    }
  }

  return { rows: trim(next), headerRow: newHeaderRow }
}
