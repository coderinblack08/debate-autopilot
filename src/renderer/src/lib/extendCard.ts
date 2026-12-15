/**
 * Cmd+E on a card: Claude reads the card and returns the extension (one or two sentences
 * ending "---that's Author"), which the app copies to the clipboard. Pure helpers; the
 * request and pending state live in useExtendCard.
 */
import type { ExtendCardInput } from '../../../shared/ai'
import { splitCites } from '../../../shared/text'
import { isBackfillSource } from './backfill'
import { sentWithoutCards, type FlowRequest } from './cardmirror'
import type { CellSource } from './flows'

/** What a card cell sends to Claude: the tag and cite are the cell's lines, the body came from CardMirror. */
export function cardRequest(text: string, source: CellSource): ExtendCardInput | null {
  if (!source.card) return null
  const { tag, cite } = splitCites(text, source.cites)
  if (!tag) return null
  return { tag, cite, body: source.card.body, ...(source.card.highlighted ? { highlighted: source.card.highlighted } : {}) }
}

const isDocxSource = (source: CellSource | undefined): boolean =>
  Boolean(source?.docPath || source?.token.startsWith('docx:'))

export interface NoCardMessageOptions {
  stalePlugin: boolean
  source?: CellSource
  /** True when an attached `.docx` blockfile was checked and didn't contain evidence for this card. */
  triedDocx?: boolean
}

/**
 * Why Cmd+E can't extend a card that has no saved evidence. Tailored to where the cell came from
 * (uploaded speech backfill, attached `.docx` blockfile, stale CardMirror plugin, or missing body).
 */
export function noCardMessage(opts: boolean | NoCardMessageOptions): string {
  const { stalePlugin, source, triedDocx } = typeof opts === 'boolean' ? { stalePlugin: opts } : opts
  if (isBackfillSource(source)) {
    return source?.title
      ? `No evidence was found under this card in “${source.title}”.`
      : 'No evidence was found under this card in the uploaded speech.'
  }
  if (isDocxSource(source)) {
    return source?.title
      ? `No evidence was found under this card in “${source.title}”.`
      : 'No evidence was found under this card in the attached blockfile.'
  }
  if (stalePlugin) {
    return "CardMirror has an older Autopilot plugin loaded, which doesn't send a card's evidence. Load cardmirror-plugin/plugin.js again in CardMirror's Settings, Plugins, then send this card again."
  }
  if (triedDocx) {
    return 'No evidence text was captured for this card or found in the attached blockfile. Reload the Autopilot plugin in CardMirror and send it again.'
  }
  return 'No evidence text was captured for this card. Reload the Autopilot plugin in CardMirror and send it again, or attach its .docx blockfile.'
}

export type ExtendCardAction =
  | { kind: 'ignore' }
  | { kind: 'notice'; message: string }
  | { kind: 'extend'; request: ExtendCardInput }
  | { kind: 'lookup'; docPath: string; tag: string; cite: string }

/**
 * Decide what Cmd+E should do on a cell:
 * - silently ignore regular text, empty cells, CardMirror headers, and analytics
 * - send the card straight to Claude when its evidence is already stored on the cell
 * - fall back to reading the evidence from an attached `.docx` blockfile when available
 * - otherwise explain honestly why the card can't be extended
 */
export function extendCardAction(
  text: string,
  source: CellSource | undefined,
  stalePlugin: boolean,
  attachedDocPath?: string
): ExtendCardAction {
  if (!source || source.heading) return { kind: 'ignore' }
  const request = cardRequest(text, source)
  if (request) return { kind: 'extend', request }
  if (!source.cites?.length) return { kind: 'ignore' }

  const { tag, cite } = splitCites(text, source.cites)
  if (!tag) return { kind: 'notice', message: 'This cell only has a cite, not a card tag to extend.' }

  const docPath = source.docPath ?? (isBackfillSource(source) ? undefined : attachedDocPath)
  if (docPath) return { kind: 'lookup', docPath, tag, cite }

  return { kind: 'notice', message: noCardMessage({ stalePlugin, source }) }
}

/** Track whether CardMirror has an older plugin loaded without clearing it on non-tag sends. */
export function nextStalePlugin(wasStale: boolean, req: FlowRequest): boolean {
  if (req.cards) return false
  return sentWithoutCards(req) ? true : wasStale
}

export interface PendingExtension {
  /** Card's cite when present (e.g. "Dagaev 25"), otherwise empty. */
  cite: string
}

/** Short statusbar summary for in-flight card extensions, or null when idle. */
export function extendingLabel(items: readonly PendingExtension[]): string | null {
  if (items.length === 0) return null
  if (items.length === 1) {
    const { cite } = items[0]
    return cite ? `Extending ${cite}…` : 'Extending card…'
  }
  return `Extending ${items.length} cards…`
}
