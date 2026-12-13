/**
 * What goes over the bridge to Debate Autopilot. Pure: no api object, no window.
 *
 * Items go out one per extracted line, in document order, and the app decides the layout
 * (which lines share a cell, what renders bold). The shapes match what
 * shreerammodi/cardmirror-ebb-plugin posts to ebb, so either plugin can drive either app.
 */

/** The app's id in the cardmirror-bridge directory. */
export const APP_ID = 'debate-autopilot'

export type SendMode = 'column' | 'cell'

export interface FlowPayload {
  mode: SendMode
  docTitle: string
  items: { kind: ExtractedKind; text: string; source: string; key: string }[]
  /** Rows the app skips below this send, so the next one reads as separate. */
  space: number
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

export function flowPayload(extract: ExtractResult, mode: SendMode, space: number): FlowPayload {
  return {
    mode,
    space,
    docTitle: extract.docTitle,
    items: extract.items.map(({ kind, text, source }) => ({
      kind,
      text,
      source,
      key: lineKey(extract.docId, text)
    }))
  }
}

export function revealPayload(extract: ExtractResult): RevealPayload {
  const keys = new Set(extract.items.map((item) => lineKey(extract.docId, item.text)))
  return { keys: [...keys], docTitle: extract.docTitle }
}
