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

export interface FlowPayloadItem {
  kind: ExtractedKind
  text: string
  source: string
  key: string
  card?: CardText
  /** Contained items under a narrowed section header so Debate Autopilot can expand it on Cmd+O. */
  children?: FlowPayloadItem[]
}

export interface FlowPayload {
  mode: SendMode
  docTitle: string
  items: FlowPayloadItem[]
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
 * carry it: the app keeps it on the cell the tag lands in. When `headerKind` matches the
 * first item, only the header is sent as a top-level cell and the rest of the section goes
 * along in `children` so Cmd+O in Debate Autopilot can expand and collapse it.
 */
export function flowPayload(
  extract: ExtractResult,
  mode: SendMode,
  space: number,
  cardFor?: (tag: string) => CardText | null,
  headerKind?: ExtractedKind | null
): FlowPayload {
  const mapItem = ({ kind, text, source }: ExtractedItem): FlowPayloadItem => {
    const card = kind === 'tag' ? cardFor?.(text) : null
    return { kind, text, source, key: lineKey(extract.docId, text), ...(card ? { card } : {}) }
  }
  const first = extract.items[0]
  const narrowed = !!headerKind && !!first && first.kind === headerKind
  const items: FlowPayloadItem[] = narrowed
    ? [
        {
          ...mapItem(first),
          ...(extract.items.length > 1 ? { children: extract.items.slice(1).map(mapItem) } : {})
        }
      ]
    : extract.items.map(mapItem)

  return {
    mode,
    space,
    docTitle: extract.docTitle,
    ...(cardFor ? { cards: true as const } : {}),
    items
  }
}

export function revealPayload(extract: ExtractResult): RevealPayload {
  const keys = new Set(extract.items.map((item) => lineKey(extract.docId, item.text)))
  return { keys: [...keys], docTitle: extract.docTitle }
}

/**
 * Count cited cards in a payload whose evidence body couldn't be read from the editor.
 * Only tags followed by a cite (with optional undertags in between) count: an uncited tag
 * is often an analytic styled as Heading 4, not a card with evidence under it.
 */
export function countMissingEvidence(items: readonly FlowPayloadItem[]): number {
  let missing = 0
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!item) continue
    if (item.children) missing += countMissingEvidence(item.children)
    if (item.kind !== 'tag' || item.card) continue
    let j = i + 1
    while (items[j]?.kind === 'undertag') j++
    if (items[j]?.kind === 'cite') missing++
  }
  return missing
}
