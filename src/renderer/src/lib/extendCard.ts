/**
 * Cmd+E on a card: Claude reads the card and returns the extension (one or two sentences
 * ending "---that's Author"), which the app copies to the clipboard. Pure helpers; the
 * request and pending state live in useExtendCard.
 */
import type { ExtendCardInput } from '../../../shared/ai'
import type { CellSource } from './flows'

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

export type ExtendCardAction =
  | { kind: 'ignore' }
  | { kind: 'notice'; message: string }
  | { kind: 'extend'; request: ExtendCardInput }

/**
 * Decide what Cmd+E should do on a cell:
 * - silently ignore regular text, empty cells, CardMirror headers, and analytics
 * - explain how to fix a card (has a cite) that arrived without its evidence
 * - otherwise send the card to Claude
 */
export function extendCardAction(
  text: string,
  source: CellSource | undefined,
  stalePlugin: boolean
): ExtendCardAction {
  if (!source || source.heading) return { kind: 'ignore' }
  const request = cardRequest(text, source)
  if (request) return { kind: 'extend', request }
  if (source.cites?.length) return { kind: 'notice', message: noCardMessage(stalePlugin) }
  return { kind: 'ignore' }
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
