/**
 * Pure helpers for per-blockfile preamble blocks: blocks that are always inserted as new rows
 * at the top of a flow (in configured order) when matching 2AC arguments to 2NC / 1NR blocks.
 */
import type { BlockMatch } from '../../../shared/ai'
import type { BlockInfo, BlockSpeech } from '../../../shared/blockfile'
import { isObject, normKey } from '../../../shared/text'
import { applyBlockMatches, blockCellSource } from './blockMatching'
import type { FlowAttachment, Row, Speech } from './flows'

/**
 * One configured preamble block for an attached `.docx` blockfile.
 * Saved in app-wide prefs keyed by the blockfile's path so it applies across all flows and rounds.
 */
export interface PreambleBlock {
  /** Level 3 heading text of the block (primary identifier when edits shift numeric indices). */
  heading: string
  /** Enclosing Level 1 (Pocket) heading, used to disambiguate duplicate headings. */
  pocket?: string
  /** Enclosing Level 2 (Hat) heading, used to disambiguate duplicate headings. */
  hat?: string
}

/** Normalized identity key for a block's heading and enclosing pocket/hat. */
export function preambleKey(block: Pick<PreambleBlock, 'heading' | 'pocket' | 'hat'>): string {
  return [normKey(block.pocket ?? ''), normKey(block.hat ?? ''), normKey(block.heading)].join('\0')
}

/** Build a persisted preamble entry from a parsed `.docx` Level 3 block. */
export function preambleFromBlock(block: BlockInfo): PreambleBlock {
  const heading = block.heading.trim()
  const pocket = block.pocket?.trim()
  const hat = block.hat?.trim()
  return {
    heading,
    ...(pocket ? { pocket } : {}),
    ...(hat ? { hat } : {})
  }
}

/** Move an item in an ordered list from `from` to `to`, returning a new array. */
export function reorderList<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items]
  const next = [...items]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

/**
 * Resolve one preamble entry against the current `.docx` blocks:
 * 1. Exact normalized match on (heading, pocket, hat)
 * 2. Fallback to (heading, hat) if the pocket was renamed or moved
 * 3. Fallback to heading alone if the hat was renamed or moved
 */
function matchPreambleBlock(entry: PreambleBlock, blocks: readonly BlockInfo[], used: Set<number>): BlockInfo | undefined {
  const wantHeading = normKey(entry.heading)
  if (!wantHeading) return undefined
  const wantPocket = normKey(entry.pocket ?? '')
  const wantHat = normKey(entry.hat ?? '')

  const free = (b: BlockInfo) => !used.has(b.index)
  return (
    blocks.find(
      (b) =>
        free(b) &&
        normKey(b.heading) === wantHeading &&
        normKey(b.pocket ?? '') === wantPocket &&
        normKey(b.hat ?? '') === wantHat
    ) ??
    (wantHat
      ? blocks.find((b) => free(b) && normKey(b.heading) === wantHeading && normKey(b.hat ?? '') === wantHat)
      : undefined) ??
    blocks.find((b) => free(b) && normKey(b.heading) === wantHeading)
  )
}

export interface ResolvedPreamble {
  /** Matched Level 3 blocks from the `.docx`, in configured preamble order. */
  resolved: BlockInfo[]
  /** Configured entries that weren't found in the `.docx` (e.g. renamed or deleted). */
  missing: PreambleBlock[]
  /** 0-based indices into `entries` that weren't found in the `.docx`. */
  missingEntryIndices: Set<number>
  /** Maps each matched `BlockInfo.index` to its 0-based position in `entries`. */
  entryIndexByBlockIndex: Map<number, number>
}

/** Resolve every configured preamble entry against the currently parsed `.docx` blocks. */
export function resolvePreambleBlocks(
  entries: readonly PreambleBlock[],
  blocks: readonly BlockInfo[]
): ResolvedPreamble {
  const resolved: BlockInfo[] = []
  const missing: PreambleBlock[] = []
  const missingEntryIndices = new Set<number>()
  const entryIndexByBlockIndex = new Map<number, number>()
  const used = new Set<number>()

  entries.forEach((entry, entryIdx) => {
    const found = matchPreambleBlock(entry, blocks, used)
    if (found) {
      used.add(found.index)
      resolved.push(found)
      entryIndexByBlockIndex.set(found.index, entryIdx)
    } else {
      missing.push(entry)
      missingEntryIndices.add(entryIdx)
    }
  })

  return { resolved, missing, missingEntryIndices, entryIndexByBlockIndex }
}

/** Filter `.docx` blocks by space-separated tokens matching heading, pocket, hat, or card tags. */
export function filterPreambleCandidates(blocks: readonly BlockInfo[], query: string): BlockInfo[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return [...blocks]
  return blocks.filter((b) => {
    const haystack = [b.heading, b.pocket, b.hat, ...(b.tags ?? [])].filter(Boolean).join(' ').toLowerCase()
    return tokens.every((t) => haystack.includes(t))
  })
}

/** Find the row index where `block` already appears in `targetSpeech`, or -1 if absent. */
function findBlockRowIndex(
  rows: readonly Row[],
  targetSpeech: BlockSpeech,
  attachment: FlowAttachment,
  block: BlockInfo
): number {
  const wantHeading = normKey(block.heading)
  return rows.findIndex((row) => {
    const text = row[targetSpeech]?.trim()
    if (!text) return false
    const srcBlock = row.src?.[targetSpeech]?.block
    if (srcBlock && srcBlock.path === attachment.path && normKey(srcBlock.heading) === wantHeading) {
      return true
    }
    return normKey(text) === wantHeading
  })
}

/** If the block cell at `headerRow` is expanded with Cmd+O, return its last child row; otherwise `headerRow`. */
function expandedGroupEnd(rows: readonly Row[], targetSpeech: BlockSpeech, headerRow: number): number {
  const groupId = rows[headerRow]?.src?.[targetSpeech]?.expandedBlockId
  if (!groupId) return headerRow
  let end = headerRow
  for (let r = headerRow + 1; r < rows.length; r++) {
    if (rows[r]?.src?.[targetSpeech]?.parentBlockId === groupId) end = r
    else break
  }
  return end
}

export interface ApplyPreambleResult {
  rows: Row[]
  preambleInserted: number
  matchedInserted: number
  missingPreambles: PreambleBlock[]
}

/**
 * Apply 2AC→2NC/1NR block matches onto existing rows and insert any configured preamble blocks
 * as new rows at the top of the flow in their configured order.
 *
 * Existing rows are matched first (so Claude's row indices align with the rows collected before
 * the AI call), and preamble rows that aren't already present in `targetSpeech` are then
 * inserted at the top without duplicating preambles from an earlier run.
 */
export function applyPreambleAndMatches(
  rows: Row[],
  speeches: Speech[],
  targetSpeech: BlockSpeech,
  attachment: FlowAttachment,
  blocks: readonly BlockInfo[],
  preambleEntries: readonly PreambleBlock[],
  matches: BlockMatch[]
): ApplyPreambleResult {
  const { resolved, missing } = resolvePreambleBlocks(preambleEntries, blocks)
  const matched =
    matches.length > 0
      ? applyBlockMatches(rows, speeches, targetSpeech, attachment, [...blocks], matches)
      : { rows, inserted: 0 }

  if (speeches.indexOf(targetSpeech) < 0 || resolved.length === 0) {
    return {
      rows: matched.rows,
      preambleInserted: 0,
      matchedInserted: matched.inserted,
      missingPreambles: missing
    }
  }

  let out: Row[] | null = null
  let cursor = 0
  let preambleInserted = 0

  for (const block of resolved) {
    const current = out ?? matched.rows
    const existingRow = findBlockRowIndex(current, targetSpeech, attachment, block)
    if (existingRow >= 0) {
      cursor = Math.max(cursor, expandedGroupEnd(current, targetSpeech, existingRow) + 1)
      continue
    }
    if (!out) out = [...matched.rows]
    const row: Row = {
      [targetSpeech]: block.heading,
      src: { [targetSpeech]: blockCellSource(attachment, block) }
    }
    out.splice(cursor, 0, row)
    cursor++
    preambleInserted++
  }

  return {
    rows: out ?? matched.rows,
    preambleInserted,
    matchedInserted: matched.inserted,
    missingPreambles: missing
  }
}

/** Sanitize persisted `blockfilePreambles` from localStorage so older or malformed data loads safely. */
export function sanitizePreambles(raw: unknown): Record<string, PreambleBlock[]> {
  if (!isObject(raw)) return {}
  const out: Record<string, PreambleBlock[]> = {}
  for (const [path, list] of Object.entries(raw)) {
    if (!path || !Array.isArray(list)) continue
    const seen = new Set<string>()
    const entries: PreambleBlock[] = []
    for (const item of list) {
      if (!isObject(item) || typeof item.heading !== 'string') continue
      const heading = item.heading.trim()
      if (!heading) continue
      const pocket = typeof item.pocket === 'string' && item.pocket.trim() ? item.pocket.trim() : undefined
      const hat = typeof item.hat === 'string' && item.hat.trim() ? item.hat.trim() : undefined
      const entry: PreambleBlock = { heading, ...(pocket ? { pocket } : {}), ...(hat ? { hat } : {}) }
      const key = preambleKey(entry)
      if (seen.has(key)) continue
      seen.add(key)
      entries.push(entry)
    }
    if (entries.length > 0) out[path] = entries
  }
  return out
}
