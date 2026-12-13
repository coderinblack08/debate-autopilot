/**
 * The body of a card, read out of CardMirror's editor so Debate Autopilot can extend it.
 *
 * The plugin API only extracts headings, tags and cites, never the evidence under them,
 * so this reads the rendered document instead. CardMirror renders a card as `.pmd-card`
 * holding a `.pmd-tag`, a `.pmd-cite-para` and one or more `.pmd-card-body` paragraphs,
 * with highlighting as `.pmd-highlight` spans. That's CardMirror's markup rather than its
 * published contract, so everything here degrades to "no body" if it changes: the send
 * still works, the card just can't be extended until the plugin catches up.
 */

export interface CardText {
  body: string
  /** The highlighted words, in order, when the card is highlighted. */
  highlighted?: string
}

export type HeaderKind = 'pocket' | 'hat' | 'block'

/** Cards are a few thousand characters; the app refuses anything past its own limit anyway. */
const MAX_BODY_CHARS = 50_000
const HEADING = '.pmd-tag, .pmd-pocket, .pmd-hat, .pmd-block, .pmd-analytic'
const SECTION_HEADERS: readonly [string, HeaderKind][] = [
  ['.pmd-pocket', 'pocket'],
  ['.pmd-hat', 'hat'],
  ['.pmd-block', 'block']
]
const SECTION_HEADER = SECTION_HEADERS.map(([cls]) => cls).join(', ')

const norm = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()

const elementAt = (node: Node | null | undefined): Element | null =>
  node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null

/** The editor the user is working in: the one holding the selection, else the whole page. */
export function activeEditor(doc: Document): ParentNode {
  return elementAt(doc.getSelection()?.anchorNode)?.closest('.ProseMirror') ?? doc
}

/**
 * The section header kind if the selection is a collapsed cursor sitting on a pocket, hat
 * or block heading, else null. CardMirror's `extractSelection()` expands a collapsed cursor
 * on a header to its entire section, so Send to Autopilot uses this to send only the header.
 */
export function headerAtCursor(doc: Document): HeaderKind | null {
  const sel = doc.getSelection()
  if (!sel || !sel.isCollapsed) return null
  const header = elementAt(sel.anchorNode)?.closest(SECTION_HEADER)
  if (!header) return null
  return SECTION_HEADERS.find(([cls]) => header.matches(cls))?.[1] ?? null
}

/** The body paragraphs belonging to a tag: inside its card, or the paragraphs after it up to the next heading. */
function bodyParagraphs(tag: Element): Element[] {
  const card = tag.closest('.pmd-card')
  if (card) return Array.from(card.querySelectorAll('.pmd-card-body'))
  const out: Element[] = []
  for (let el = tag.nextElementSibling; el && !el.matches(HEADING); el = el.nextElementSibling) {
    if (el.matches('.pmd-card-body')) out.push(el)
  }
  return out
}

/** Find the card under a tag the plugin just extracted, by the tag's text. */
export function readCard(root: ParentNode, tagText: string): CardText | null {
  const want = norm(tagText)
  if (!want) return null
  const tag = Array.from(root.querySelectorAll('.pmd-tag')).find((el) => norm(el.textContent) === want)
  if (!tag) return null
  const paragraphs = bodyParagraphs(tag)
  const body = paragraphs
    .map((p) => norm(p.textContent))
    .filter(Boolean)
    .join('\n')
  if (!body || body.length > MAX_BODY_CHARS) return null
  const highlighted = paragraphs
    .flatMap((p) => Array.from(p.querySelectorAll('.pmd-highlight')).map((h) => norm(h.textContent)))
    .filter(Boolean)
    .join(' ')
  return highlighted ? { body, highlighted } : { body }
}
