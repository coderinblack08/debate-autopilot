/**
 * Arcade mode's scoring rules: what an edit to the flow is worth, the combo it keeps alive,
 * the shout it earns, and the "garbage" (unanswered arguments) waiting on the speech being
 * flowed. Pure functions, so the rules are tested without a renderer.
 */
import type { Row, Speech } from '@/lib/flows'

/** Something that happened to the flow between two renders. */
export type GameEvent =
  /** A cell went from empty to having text. `answers` when it sits beside an argument in the previous column. */
  | { kind: 'cell'; r: number; c: number; text: string; answers: boolean }
  /** A cell's text changed but it stayed non-empty. */
  | { kind: 'edit'; r: number; c: number }
  /** A cell was emptied. */
  | { kind: 'clear'; r: number; c: number }
  /** A cell was marked as an extension (Cmd+E). */
  | { kind: 'extend'; r: number; c: number }
  /** A cell was highlighted (Cmd+H). */
  | { kind: 'highlight'; r: number; c: number }
  /** Every column of the row now has text: the arcade's "line clear". */
  | { kind: 'fullRow'; r: number }

const filled = (row: Row | undefined, s: Speech) => Boolean(row?.[s]?.trim())

/** What changed between two versions of the same flow's rows. */
export function diffRows(prev: Row[], next: Row[], speeches: Speech[]): GameEvent[] {
  const events: GameEvent[] = []
  // Row deletes shift everything up; diffing cell by cell would read that as a wave of
  // clears and new cells, so a shorter flow is scored as nothing at all.
  if (next.length < prev.length) return events
  for (let r = 0; r < next.length; r++) {
    const a = prev[r]
    const b = next[r]
    if (a === b) continue
    let rowGrew = false
    speeches.forEach((s, c) => {
      const had = filled(a, s)
      const has = filled(b, s)
      if (!had && has) {
        rowGrew = true
        const answers = c > 0 && filled(b, speeches[c - 1])
        events.push({ kind: 'cell', r, c, text: b[s]!.trim(), answers })
      } else if (had && !has) {
        events.push({ kind: 'clear', r, c })
      } else if (had && has && a![s] !== b[s]) {
        events.push({ kind: 'edit', r, c })
      }
      if (!a?.ext?.[s] && b?.ext?.[s]) events.push({ kind: 'extend', r, c })
      if (!a?.hl?.[s] && b?.hl?.[s]) events.push({ kind: 'highlight', r, c })
    })
    if (rowGrew && speeches.every((s) => filled(b, s))) events.push({ kind: 'fullRow', r })
  }
  return events
}

/**
 * Arguments in column `col` that nothing in the next column answers yet. An argument at row
 * r owns the rows down to the next argument in its column; any text beside it in that span
 * counts as an answer, since a response often takes more than one row.
 */
export function unanswered(rows: Row[], speeches: Speech[], col: number): number {
  const speech = speeches[col]
  const reply = speeches[col + 1]
  if (!speech || !reply) return 0
  let count = 0
  for (let r = 0; r < rows.length; r++) {
    if (!filled(rows[r], speech)) continue
    let answered = false
    for (let k = r; k < rows.length && (k === r || !filled(rows[k], speech)); k++) {
      if (filled(rows[k], reply)) {
        answered = true
        break
      }
    }
    if (!answered) count++
  }
  return count
}

/** Debate words that earn a named shout when a cell starts with or contains them. */
const CALLOUTS: [RegExp, string][] = [
  [/\b(turns?|link turn|impact turn)\b/i, 'TURN!'],
  [/\b(perm|pdb|perm do both)\b/i, 'PERM'],
  [/\b(conceded|dropped|concede)\b/i, 'CONCEDED!'],
  [/\b(no link|nl)\b/i, 'NO LINK'],
  [/\b(outweighs?|o\/w)\b/i, 'OUTWEIGHS'],
  [/\b(non[- ]?unique|nu)\b/i, 'NON-UNIQUE'],
  [/\b(extinction|nuclear war|nuke war)\b/i, 'EXTINCTION'],
  [/\b(theory|condo|t\b|topicality)\b/i, 'THEORY'],
  [/\b(cross[- ]?apply|x-?apply)\b/i, 'CROSS-APPLY']
]

/** The named shout for a cell's text, if it says something worth shouting about. */
export function calloutFor(text: string): string | null {
  for (const [re, label] of CALLOUTS) if (re.test(text)) return label
  return null
}

/** How much a cell says, on the single/double/triple scale. */
export function sizeLabel(text: string): string {
  const words = text.split(/\s+/).filter(Boolean).length
  if (words >= 12) return 'MEGA'
  if (words >= 7) return 'TRIPLE'
  if (words >= 3) return 'DOUBLE'
  return 'SINGLE'
}

/** Time a combo survives without a new cell. */
export const COMBO_WINDOW_MS = 8000

export interface GameState {
  score: number
  /** Cells added in a row with no gap longer than COMBO_WINDOW_MS. 0 = no combo. */
  combo: number
  /** Answers (cells beside the previous column's argument) in a row. */
  backToBack: number
  /** Cells added this session. */
  cells: number
  level: number
  /** When the last cell went in, for the combo window. */
  lastCellAt: number
}

export const INITIAL: GameState = { score: 0, combo: 0, backToBack: 0, cells: 0, level: 1, lastCellAt: 0 }

/** A shout to show, and how loudly: 0 is a tick, 3 shakes the screen. */
export interface Shout {
  text: string
  sub?: string
  tier: 0 | 1 | 2 | 3
}

/** Cells per level. */
export const CELLS_PER_LEVEL = 10

/** Score events into the next state and the shouts they earn. */
export function play(state: GameState, events: GameEvent[], now: number): { state: GameState; shouts: Shout[] } {
  let s = { ...state }
  const shouts: Shout[] = []
  // The combo lapses if the window ran out before this batch.
  if (s.combo > 0 && now - s.lastCellAt > COMBO_WINDOW_MS) s = { ...s, combo: 0, backToBack: 0 }

  for (const e of events) {
    if (e.kind === 'cell') {
      const combo = s.combo + 1
      const backToBack = e.answers ? s.backToBack + 1 : 0
      const callout = calloutFor(e.text)
      const base = 100 + Math.min(e.text.length, 200)
      const gained = Math.round(base * (1 + 0.25 * (combo - 1)) * (backToBack > 1 ? 1.5 : 1) * (callout ? 2 : 1))
      const cells = s.cells + 1
      const level = Math.floor(cells / CELLS_PER_LEVEL) + 1
      const leveledUp = level > s.level
      s = { ...s, score: s.score + gained, combo, backToBack, cells, level, lastCellAt: now }
      const sub = [combo > 1 && `${combo} COMBO`, backToBack > 1 && `B2B ×${backToBack - 1}`].filter(Boolean).join(' · ')
      shouts.push({
        text: callout ?? (e.answers ? `CLASH ${sizeLabel(e.text)}` : sizeLabel(e.text)),
        sub: sub || `+${gained}`,
        tier: callout ? 2 : combo >= 5 ? 2 : 1
      })
      if (leveledUp) {
        shouts.push({ text: `LEVEL ${level}`, sub: rankFor(s.score), tier: 3 })
      }
    } else if (e.kind === 'edit') {
      s = { ...s, score: s.score + 10 }
    } else if (e.kind === 'extend') {
      s = { ...s, score: s.score + 300 }
      shouts.push({ text: 'EXTEND', sub: '+300', tier: 2 })
    } else if (e.kind === 'highlight') {
      s = { ...s, score: s.score + 50 }
      shouts.push({ text: 'MARKED', sub: '+50', tier: 1 })
    } else if (e.kind === 'fullRow') {
      s = { ...s, score: s.score + 2000 }
      shouts.push({ text: 'FULL FLOW', sub: '+2000', tier: 3 })
    }
  }
  return { state: s, shouts }
}

/** Score for each waiting argument answered in the column being flowed. */
export const CLEAR_POINTS = 250

/** The letter rank for a score, D through X. */
export function rankFor(score: number): string {
  if (score >= 100_000) return 'X'
  if (score >= 50_000) return 'SS'
  if (score >= 25_000) return 'S'
  if (score >= 10_000) return 'A'
  if (score >= 4_000) return 'B'
  if (score >= 1_000) return 'C'
  return 'D'
}

/** Keys per minute over a sliding window of keystroke times (ms). */
export function keysPerMinute(times: number[], now: number, windowMs = 10_000): number {
  const recent = times.filter((t) => now - t <= windowMs)
  return Math.round((recent.length * 60_000) / windowMs)
}
