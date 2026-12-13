/**
 * Cmd+E on a card: Claude reads the card and writes the extension (one or two sentences
 * ending "---that's Author") into the same team's next speech. Pure helpers; the request
 * and the pending state live in useExtendCard.
 */
import type { ExtendCardInput } from '../../../shared/ai'
import { nextSameSide, shiftColumnDown, writeCell } from './extend'
import { speechSide, type CellSource, type Row, type Speech } from './flows'
import { trim, type Pos } from './grid'

/** What a card cell sends to Claude: the tag and cite are the cell's lines, the body came from CardMirror. */
export function cardRequest(text: string, source: CellSource): ExtendCardInput | null {
  if (!source.card) return null
  const lines = text.split('\n')
  const cites = new Set(source.cites ?? [])
  const tag = lines.filter((_, i) => !cites.has(i)).join(' ').trim()
  const cite = lines.filter((_, i) => cites.has(i)).join(' ').trim()
  if (!tag) return null
  return { tag, cite, body: source.card.body, ...(source.card.highlighted ? { highlighted: source.card.highlighted } : {}) }
}

/**
 * Why Cmd+E can't extend a card that arrived without its evidence. When the plugin loaded in
 * CardMirror is an older build, sending the card again wouldn't help, so say what would.
 */
export const noCardMessage = (stalePlugin: boolean) =>
  stalePlugin
    ? "CardMirror has an older Autopilot plugin loaded, which doesn't send a card's evidence. Load cardmirror-plugin/plugin.js again in CardMirror's Settings, Plugins, then send this card again."
    : 'This card arrived without its evidence, so there is nothing to extend from. Send it from CardMirror again.'

/**
 * Where the card is now. Claude takes a few seconds, and the user may insert or delete rows
 * meanwhile, so look the cell up again by its CardMirror token: where it was first, then
 * anywhere in the same column, then anywhere at all.
 */
export function findCard(rows: Row[], speeches: Speech[], token: string, was: Pos): Pos | null {
  const at = (r: number, c: number) => rows[r]?.src?.[speeches[c]]?.token === token
  if (at(was.r, was.c)) return was
  for (let r = 0; r < rows.length; r++) if (at(r, was.c)) return { r, c: was.c }
  for (let r = 0; r < rows.length; r++)
    for (let c = 0; c < speeches.length; c++) if (at(r, c)) return { r, c }
  return null
}

export type PlaceResult = { ok: true; rows: Row[]; target: Pos } | { ok: false; error: string }

export interface PendingExtension {
  /** Card's cite when present (e.g. "Dagaev 25"), otherwise empty. */
  cite: string
  /** Speech the extension will land in (e.g. "2NC"). */
  to: Speech
}

/**
 * Destination cells (`"r,c"`) waiting for a card extension to land. Derived from the current
 * rows so row inserts/deletes or deleting a card keep the placeholders in sync with where
 * `placeExtension` will write.
 */
export function pendingTargets(rows: Row[], speeches: Speech[], pendingTokens: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  if (!pendingTokens.size) return out
  for (let r = 0; r < rows.length; r++) {
    const src = rows[r].src
    if (!src) continue
    for (let c = 0; c < speeches.length; c++) {
      const token = src[speeches[c]]?.token
      if (!token || !pendingTokens.has(token)) continue
      const tc = nextSameSide(speeches, c)
      if (tc >= 0) out.add(`${r},${tc}`)
    }
  }
  return out
}

/** Short statusbar summary for in-flight card extensions, or null when idle. */
export function extendingLabel(items: readonly PendingExtension[]): string | null {
  if (items.length === 0) return null
  if (items.length === 1) {
    const { cite, to } = items[0]
    return cite ? `Extending ${cite} → ${to}…` : `Extending card → ${to}…`
  }
  return `Extending ${items.length} cards…`
}

/**
 * Write an extension of the card at `at` into the same team's next speech, on the same row,
 * marked as an extension. Like Cmd+E on text, it never overwrites: if that cell is taken,
 * the column shifts down one to make room.
 */
export function placeExtension(rows: Row[], speeches: Speech[], at: Pos, text: string): PlaceResult {
  const tc = nextSameSide(speeches, at.c)
  if (tc < 0) {
    const from = speeches[at.c]
    return { ok: false, error: `The ${from} is the ${speechSide(from)}'s last speech, so there's nowhere to extend it.` }
  }
  const to = speeches[tc]
  const next = rows[at.r]?.[to] ? [...shiftColumnDown(rows, to, at.r, 1)] : [...rows]
  while (next.length <= at.r) next.push({})
  next[at.r] = writeCell(next[at.r], to, { text, ext: true, hl: next[at.r]?.hl?.[to] })
  return { ok: true, rows: trim(next), target: { r: at.r, c: tc } }
}
