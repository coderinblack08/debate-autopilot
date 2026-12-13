/**
 * What goes over the bridge to Debate Autopilot. Pure: no api object, no window.
 *
 * Items go out one per extracted line, in document order, and the app decides the layout
 * (which lines share a cell, what renders bold). The shapes match what
 * shreerammodi/cardmirror-ebb-plugin posts to ebb, so either plugin can drive either app.
 */

import type { CardText } from './card'

/** The app's id in the cardmirror-bridge directory. */
export const APP_ID = 'debate-autopilot'

export type SendMode = 'column' | 'cell'

export interface FlowPayload {
  mode: SendMode
  docTitle: string
  items: { kind: ExtractedKind; text: string; source: string; key: string; card?: CardText }[]
  /** Rows the app skips below this send, so the next one reads as separate. */
  space: number
  /**
   * Set by a build that reads card bodies, whether or not this send found any. Without it
   * the app knows the plugin loaded in CardMirror predates Cmd+E and says to reload it.
   */
  cards?: true
}

export interface RevealPayload {
  keys: string[]
  docTitle: string
}

/**
 * How a line is found again later. The app stores this next to the cell and only ever
 * compares it for equality, so the same line extracted twice has to produce the same
 * string: the document's id plus the text, case-folded so a recapitalized tag still matches.
 */
export const lineKey = (docId: string, text: string) => `${docId}|${text.toLowerCase()}`

/**
 * When the cursor is collapsed on a section header (pocket, hat or block), CardMirror's
 * `extractSelection()` expands to the entire section under it. Narrow that to just the
 * header itself so sending from a header drops one cell instead of the whole section.
 */
export function narrowToHeader(extract: ExtractResult, headerKind: ExtractedKind | null): ExtractResult {
  const first = extract.items[0]
  if (!headerKind || !first || first.kind !== headerKind) return extract
  return { ...extract, items: [first] }
}

/**
 * `cardFor` finds the evidence under a tag, so the app can extend the card later. Only tags
 * carry it: the app keeps it on the cell the tag lands in.
 */
export function flowPayload(
  extract: ExtractResult,
  mode: SendMode,
  space: number,
  cardFor?: (tag: string) => CardText | null
): FlowPayload {
  return {
    mode,
    space,
    docTitle: extract.docTitle,
    ...(cardFor ? { cards: true as const } : {}),
    items: extract.items.map(({ kind, text, source }) => {
      const card = kind === 'tag' ? cardFor?.(text) : null
      return { kind, text, source, key: lineKey(extract.docId, text), ...(card ? { card } : {}) }
    })
  }
}

export function revealPayload(extract: ExtractResult): RevealPayload {
  const keys = new Set(extract.items.map((item) => lineKey(extract.docId, item.text)))
  return { keys: [...keys], docTitle: extract.docTitle }
}
