import { speechesFor, type Flow, type Side, type Speech } from './flows'
import type { Pos } from './grid'

/** A half-open character range [start, end) of a cell's text that matched the query. */
export type Range = [number, number]

export interface CellHit {
  flowId: string
  flowName: string
  flowSide: Side
  speech: Speech
  pos: Pos
  text: string
  ranges: Range[]
  score: number
}

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch)
const atWordStart = (text: string, i: number) => !isWordChar(text[i - 1])

/**
 * Match one query token (already lowercased) against lowercased text. A literal substring
 * wins outright, best at a word start; failing that the token's characters may appear in
 * order with gaps, so "strt cst" finds "strat cost". Gappy matches have to stay compact,
 * or every long card would match every short query.
 */
function matchToken(token: string, text: string): { score: number; ranges: Range[] } | null {
  let at = -1
  for (let i = text.indexOf(token); i !== -1; i = text.indexOf(token, i + 1)) {
    if (at === -1) at = i
    if (atWordStart(text, i)) {
      at = i
      break
    }
  }
  if (at !== -1) {
    // Whole words beat prefixes, and prefixes beat matches inside a word.
    const bonus = (atWordStart(text, at) ? 8 : 0) + (isWordChar(text[at + token.length]) ? 0 : 4)
    return { score: 10 * token.length + bonus, ranges: [[at, at + token.length]] }
  }
  if (token.length < 2) return null

  // Try each place the first character occurs and keep the most compact in-order match.
  let best: { score: number; ranges: Range[] } | null = null
  for (let start = text.indexOf(token[0]); start !== -1; start = text.indexOf(token[0], start + 1)) {
    const ranges: Range[] = []
    let i = start
    let score = 0
    let ok = true
    for (let k = 0; k < token.length; k++) {
      const j = k === 0 ? start : text.indexOf(token[k], i)
      if (j === -1) {
        ok = false
        break
      }
      const last = ranges[ranges.length - 1]
      if (last && last[1] === j) {
        last[1] = j + 1
        score += 5
      } else {
        ranges.push([j, j + 1])
        score += atWordStart(text, j) ? 4 : 1
      }
      i = j + 1
    }
    if (!ok) break // later starts can't do better once a character is missing
    const span = i - start
    if (span > token.length * 3) continue
    score -= span - token.length
    if (!best || score > best.score) best = { score, ranges }
  }
  return best
}

/** Sort and merge overlapping or touching ranges. */
function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const out: Range[] = []
  for (const [s, e] of sorted) {
    const last = out[out.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

/**
 * Score a cell's text against a query, or null if it doesn't match. Every whitespace-
 * separated word of the query has to match somewhere, in any order; the whole query
 * appearing verbatim scores highest.
 */
export function scoreText(query: string, text: string): { score: number; ranges: Range[] } | null {
  const q = query.trim().toLowerCase()
  if (!q || !text) return null
  const lower = text.toLowerCase()
  let score = 0
  const ranges: Range[] = []
  for (const token of q.split(/\s+/)) {
    const m = matchToken(token, lower)
    if (!m) return null
    score += m.score
    ranges.push(...m.ranges)
  }
  if (q.includes(' ') && lower.includes(q)) score += 20
  // Among equal matches, the shorter cell is the more specific one.
  score -= Math.min(10, text.length / 40)
  return { score, ranges: mergeRanges(ranges) }
}

/** Search every non-empty cell of every flow, best match first. */
export function searchCells(flows: Flow[], query: string, limit = 50): CellHit[] {
  if (!query.trim()) return []
  const hits: CellHit[] = []
  for (const flow of flows) {
    const speeches = speechesFor(flow.side)
    flow.rows.forEach((row, r) => {
      speeches.forEach((speech, c) => {
        const text = row[speech]
        if (!text) return
        const m = scoreText(query, text)
        if (m) {
          hits.push({ flowId: flow.id, flowName: flow.name, flowSide: flow.side, speech, pos: { r, c }, text, ...m })
        }
      })
    })
  }
  // Array.prototype.sort is stable, so ties keep flow, row, column order.
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

/**
 * Text to show for a hit on one line: newlines flattened, and if the first match sits far
 * into a long cell, the start cut (at a word boundary) so the match stays visible.
 * Ranges are shifted to match the returned text.
 */
export function snippet(text: string, ranges: Range[], lead = 24): { text: string; ranges: Range[] } {
  // Flattening shortens the text, so record where each original index lands.
  let flat = ''
  const map: number[] = []
  for (const [piece] of text.matchAll(/\s*\n\s*|[^]/g)) {
    for (let k = 0; k < piece.length; k++) map.push(flat.length)
    flat += piece.length > 1 || piece === '\n' ? ' ' : piece
  }
  map.push(flat.length)
  let shifted: Range[] = ranges.map(([s, e]) => [map[s], Math.max(map[s] + 1, map[e])])
  const first = shifted[0]?.[0] ?? 0
  if (first <= lead + 8) return { text: flat, ranges: shifted }
  let cut = first - lead
  const space = flat.lastIndexOf(' ', cut)
  if (space !== -1 && first - space < lead * 2) cut = space + 1
  const prefix = '… '
  shifted = shifted.map(([s, e]) => [s - cut + prefix.length, e - cut + prefix.length])
  return { text: prefix + flat.slice(cut), ranges: shifted }
}
