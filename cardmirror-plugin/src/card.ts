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
const HEADING = '.pmd-tag, .pmd-pocket, .pmd-hat, .pmd-block, .pmd-analytic, h1, h2, h3, h4'
const NON_BODY = `${HEADING}, .pmd-cite-para, .pmd-undertag`
const CITE_EL = '.pmd-cite-para, .pmd-cite'
const BLOCK_CONTAINERS = 'p, blockquote, li'
const WIDGET_TAGS = new Set(['BUTTON', 'SVG', 'STYLE', 'SCRIPT'])
const SECTION_HEADERS: readonly [string, HeaderKind][] = [
  ['.pmd-pocket', 'pocket'],
  ['.pmd-hat', 'hat'],
  ['.pmd-block', 'block']
]
const SECTION_HEADER = SECTION_HEADERS.map(([cls]) => cls).join(', ')

const norm = (text: string | null | undefined) =>
  (text ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const matchKey = (text: string | null | undefined) =>
  norm(text)
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase()

const elementAt = (node: Node | null | undefined): Element | null =>
  node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null

/** Extract element text, turning `<br>` into spaces and optionally skipping ProseMirror UI widgets. */
function nodeText(node: Node, skipWidgets: boolean): string {
  if (node.nodeType === 3) return node.nodeValue ?? ''
  if (node.nodeType !== 1) return ''
  const el = node as Element
  if (el.tagName === 'BR') return ' '
  if (skipWidgets && (WIDGET_TAGS.has(el.tagName) || el.getAttribute('contenteditable') === 'false')) return ''
  let out = ''
  for (let child = el.firstChild; child; child = child.nextSibling) out += nodeText(child, skipWidgets)
  return out
}

const isAfter = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & 4) // DOCUMENT_POSITION_FOLLOWING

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

/** Collect leaf paragraph-like blocks inside `el` when `.pmd-card-body` classes aren't present. */
function collectFallbackBlocks(el: Element, tag: Element): Element[] {
  if (el === tag || el.matches(NON_BODY)) return []
  if (el.contains(tag) || el.querySelector(NON_BODY)) {
    const out: Element[] = []
    for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
      out.push(...collectFallbackBlocks(child, tag))
    }
    return out
  }
  const nested = el.querySelectorAll(BLOCK_CONTAINERS)
  if (nested.length > 0 && !el.matches(BLOCK_CONTAINERS)) {
    return Array.from(nested).filter((n) => !n.matches(NON_BODY) && !n.querySelector(CITE_EL))
  }
  if (el.querySelector(CITE_EL)) return []
  return [el]
}

/** The body paragraphs belonging to a tag: inside its card, or the paragraphs after it up to the next heading. */
function bodyParagraphs(tag: Element): Element[] {
  const card = tag.closest('.pmd-card')
  if (card) {
    const explicit = Array.from(card.querySelectorAll('.pmd-card-body'))
    if (explicit.length > 0) return explicit
    const out: Element[] = []
    for (let el = card.firstElementChild; el; el = el.nextElementSibling) {
      for (const block of collectFallbackBlocks(el, tag)) {
        if (isAfter(tag, block)) out.push(block)
      }
    }
    return out
  }
  const explicit: Element[] = []
  const fallback: Element[] = []
  for (let el = tag.nextElementSibling; el && !el.matches(HEADING); el = el.nextElementSibling) {
    if (el.querySelector(HEADING)) break
    if (el.matches('.pmd-card-body')) {
      explicit.push(el)
    } else {
      const inner = Array.from(el.querySelectorAll('.pmd-card-body'))
      if (inner.length > 0) explicit.push(...inner)
      else fallback.push(...collectFallbackBlocks(el, tag))
    }
  }
  return explicit.length > 0 ? explicit : fallback
}

function extractCardText(tag: Element): CardText | null {
  const paragraphs = bodyParagraphs(tag)
  const rawBody = paragraphs
    .map((p) => norm(nodeText(p, true)) || norm(nodeText(p, false)))
    .filter(Boolean)
    .join('\n')
  if (!rawBody) return null
  const body = rawBody.length > MAX_BODY_CHARS ? rawBody.slice(0, MAX_BODY_CHARS).trimEnd() : rawBody
  const rawHighlighted = paragraphs
    .flatMap((p) => {
      const spans = p.querySelectorAll('.pmd-highlight')
      const nodes = spans.length > 0 ? spans : p.querySelectorAll('mark')
      return Array.from(nodes).map((h) => norm(nodeText(h, true)) || norm(nodeText(h, false)))
    })
    .filter(Boolean)
    .join(' ')
  const highlighted =
    rawHighlighted.length > MAX_BODY_CHARS ? rawHighlighted.slice(0, MAX_BODY_CHARS).trimEnd() : rawHighlighted
  return highlighted ? { body, highlighted } : { body }
}

function tagElements(root: ParentNode): Element[] {
  const tags = Array.from(root.querySelectorAll('.pmd-tag'))
  return tags.length > 0 ? tags : Array.from(root.querySelectorAll('h4'))
}

function tagMatchesExact(el: Element, want: string): boolean {
  return matchKey(nodeText(el, true)) === want || matchKey(nodeText(el, false)) === want
}

function tagMatchesFuzzy(el: Element, want: string): boolean {
  if (want.length < 6) return false
  for (const skip of [true, false]) {
    const key = matchKey(nodeText(el, skip))
    if (key.length < 6) continue
    if (key.includes(want) && want.length >= key.length * 0.6) return true
    if (want.includes(key) && key.length >= want.length * 0.6) return true
  }
  return false
}

function findTagIndex(tags: readonly Element[], start: number, want: string): number {
  const scan = (pred: (el: Element) => boolean) => {
    for (let i = start; i < tags.length; i++) {
      const el = tags[i]
      if (el && pred(el)) return i
    }
    for (let i = 0; i < start; i++) {
      const el = tags[i]
      if (el && pred(el)) return i
    }
    return -1
  }
  const exact = scan((el) => tagMatchesExact(el, want))
  return exact >= 0 ? exact : scan((el) => tagMatchesFuzzy(el, want))
}

/** Where in `tags` to start scanning based on the user's current selection, so duplicate tags pick the right card. */
function selectionStartIndex(doc: Document, root: ParentNode, tags: readonly Element[]): number {
  if (tags.length === 0) return 0
  const sel = doc.getSelection()
  if (!sel || sel.rangeCount === 0) return 0
  const anchor = elementAt(sel.getRangeAt(0).startContainer)
  if (!anchor) return 0
  if (root !== doc && !(root as Node).contains(anchor)) return 0

  const directTag = anchor.closest('.pmd-tag, h4') ?? anchor.closest('.pmd-card')?.querySelector('.pmd-tag, h4')
  if (directTag) {
    const i = tags.indexOf(directTag)
    if (i >= 0) return i
  }

  if (!anchor.closest(HEADING)) {
    let cur: Element | null = anchor
    while (
      cur &&
      cur.parentElement &&
      cur.parentElement !== root &&
      !cur.matches('.pmd-card-body, .pmd-cite-para, .pmd-undertag')
    ) {
      cur = cur.parentElement
    }
    for (let el = cur?.previousElementSibling ?? null; el; el = el.previousElementSibling) {
      if (el.matches('.pmd-tag, h4')) {
        const i = tags.indexOf(el)
        if (i >= 0) return i
        break
      }
      if (el.matches(HEADING)) break
    }
  }

  const firstAfter = tags.findIndex((t) => isAfter(anchor, t))
  return firstAfter >= 0 ? firstAfter : 0
}

/** Find the card under a tag the plugin just extracted, by the tag's text. */
export function readCard(root: ParentNode, tagText: string): CardText | null {
  const want = matchKey(tagText)
  if (!want) return null
  const tags = tagElements(root)
  const idx = findTagIndex(tags, 0, want)
  const match = idx >= 0 ? tags[idx] : undefined
  return match ? extractCardText(match) : null
}

/**
 * Stateful reader for one send: starts at the user's selection and advances through tags in
 * document order so duplicate tags and multi-card selections each read their own evidence.
 */
export function createCardReader(doc: Document): (tagText: string) => CardText | null {
  const root = activeEditor(doc)
  const tags = tagElements(root)
  let searchFrom = selectionStartIndex(doc, root, tags)

  return (tagText: string) => {
    const want = matchKey(tagText)
    if (!want) return null
    const idx = findTagIndex(tags, searchFrom, want)
    const match = idx >= 0 ? tags[idx] : undefined
    if (match) {
      searchFrom = idx + 1
      return extractCardText(match)
    }
    return root !== doc ? readCard(doc, tagText) : null
  }
}
