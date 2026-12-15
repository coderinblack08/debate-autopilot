/**
 * Pure OOXML (.docx) parser and speech-document builder for CardMirror / Verbatim files.
 *
 * Works in both Electron's main process and the browser preview (uses only JSZip).
 *
 * Debate blockfiles follow the Word / Verbatim heading hierarchy:
 *   Heading 1 (outlineLvl 0) = Pocket
 *   Heading 2 (outlineLvl 1) = Hat
 *   Heading 3 (outlineLvl 2) = Block
 *   Heading 4 (outlineLvl 3) = Tag (card header)
 *
 * When exporting a 2NC or 1NR speech, matched blocks are spliced directly as raw OOXML
 * elements from the source `.docx` archive, preserving 100% of highlighting, underlining,
 * bolding, shrunk text, hyperlinks, and Verbatim styles.
 */
import JSZip from 'jszip'
import {
  basedOnMap,
  decodeXmlEntities,
  escapeXml,
  extractParagraphText,
  headingLevelFromName,
  inheritStyles,
  openDocx,
  paragraphHeadingLevel,
  paragraphStyleId,
  readRuns,
  readStyles,
  runHighlighted,
  runStyleId,
  splitChildElements,
  toggle,
  type HeadingLevel
} from './ooxml'
import { nonCiteText, norm, normKey, splitCites } from './text'
import type { CardText } from '../renderer/src/lib/flows'
import type {
  BlockContentItem,
  BlockInfo,
  BlockJumpTarget,
  ExportItem,
  ExportSpeechRequest,
  ReadBlockResult
} from './blockfile'

export interface ParsedBlock extends BlockInfo {
  /** Exact raw XML of the Heading 3 paragraph and every body element under it until the next Heading 1–3. */
  elements: string[]
  /** CardMirror heading UUID from `pmd-heading-<uuid>` bookmark on the Heading 3 paragraph, if present. */
  headingId?: string
}

export interface ParsedCard {
  tag: string
  /** Exact raw XML of the Heading 4 paragraph and every body element under it until the next Heading 1–4. */
  elements: string[]
}

export interface ParsedDocx {
  blocks: ParsedBlock[]
  cards: ParsedCard[]
  /** Raw `word/styles.xml` text when present, used for block content extraction. */
  stylesXml?: string | null
  /** CardMirror document UUID from `docProps/custom.xml` (`cmirDocId`), when saved by CardMirror. */
  cmirDocId?: string | null
  /** Source document filename (e.g. `Primacy K---Healthcare.docx`), when known. */
  docTitle?: string
  /** The base document.xml wrapper before `<w:body>` and after `</w:body>`. */
  beforeBody: string
  bodyOpenTag: string
  afterBody: string
  /** Trailing `<w:sectPr>...</w:sectPr>` from `<w:body>`, if present. */
  sectPr: string
}

const MAX_TAGS_PER_BLOCK = 6
const MAX_CARD_CHARS = 50_000

// --- styles & heading detection ----------------------------------------------

const ANALYTIC_STYLE_XML = `<w:style w:type="paragraph" w:styleId="Analytic">
    <w:name w:val="Analytic"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="80" w:after="40"/><w:outlineLvl w:val="3"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="22"/></w:rPr>
  </w:style>`

const isAnalyticStyle = (s: { styleId: string; name: string }) => /analytic/i.test(s.styleId) || /analytic/i.test(s.name)
const isUndertagStyle = (s: { styleId: string; name: string }) => /undertag/i.test(s.styleId) || /undertag/i.test(s.name)

/**
 * Find an existing CardMirror / Verbatim analytic paragraph style in `word/styles.xml`
 * (any paragraph style whose id or name contains "analytic", case-insensitive).
 */
function findAnalyticStyleId(stylesXml: string | null): string | null {
  return readStyles(stylesXml).find((s) => s.type === 'paragraph' && isAnalyticStyle(s))?.styleId ?? null
}

/** Ensure `word/styles.xml` has a CardMirror-recognized Analytic paragraph style and return its styleId. */
function ensureAnalyticStyle(stylesXml: string | null): { styleId: string; stylesXml: string | null } {
  const existing = findAnalyticStyleId(stylesXml)
  if (existing) return { styleId: existing, stylesXml }
  if (!stylesXml) return { styleId: 'Analytic', stylesXml: null }
  const closeIdx = stylesXml.lastIndexOf('</w:styles>')
  if (closeIdx < 0) return { styleId: 'Analytic', stylesXml }
  return {
    styleId: 'Analytic',
    stylesXml: stylesXml.slice(0, closeIdx) + ANALYTIC_STYLE_XML + '\n' + stylesXml.slice(closeIdx)
  }
}

/** Parse `word/styles.xml` into a map of styleId -> heading level (1–4). */
function parseStyleHeadings(stylesXml: string | null): Map<string, HeadingLevel> {
  const styles = readStyles(stylesXml)
  const direct = new Map<string, HeadingLevel>()
  // CardMirror analytics and undertags may carry outlineLvl 3 or basedOn Heading4, but they are not Heading 4 card tags.
  const nonHeading = new Set(styles.filter((s) => isAnalyticStyle(s) || isUndertagStyle(s)).map((s) => s.styleId))
  for (const style of styles) {
    if (nonHeading.has(style.styleId)) continue
    const level = style.outline ?? (style.name ? headingLevelFromName(style.name) : null) ?? headingLevelFromName(style.styleId)
    if (level) direct.set(style.styleId, level)
  }
  return inheritStyles(direct, basedOnMap(styles), headingLevelFromName, (id) => nonHeading.has(id))
}

// --- CardMirror provenance tokens --------------------------------------------

/** Encode a UTF-8 string as unpadded base64url (works in both Node and browser). */
function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Extract CardMirror's document UUID (`cmirDocId`) from `docProps/custom.xml`, if present. */
function extractCmirDocId(customXml: string | null): string | null {
  if (!customXml) return null
  const m = customXml.match(
    /<property\b[^>]*\bname="cmirDocId"[^>]*>[\s\S]*?<vt:lpwstr>([^<]+)<\/vt:lpwstr>/i
  )
  return m ? decodeXmlEntities(m[1]).trim() || null : null
}

/** Extract CardMirror's heading UUID from a paragraph's `pmd-heading-<uuid>` bookmark, if present. */
function extractHeadingId(pXml: string): string | undefined {
  const m = pXml.match(/<w:bookmarkStart\b[^>]*\bw:name="pmd-heading-([^"]+)"/)
  return m ? decodeXmlEntities(m[1]).trim() || undefined : undefined
}

/** Build a `cmsrc1.` provenance token CardMirror's `/jump` endpoint can scroll to. */
export function buildCardMirrorToken(opts: {
  docId: string
  docTitle?: string
  headingId?: string
  quote: string
}): string {
  const payload = {
    docId: opts.docId,
    ...(opts.docTitle ? { docTitle: opts.docTitle } : {}),
    ...(opts.headingId ? { headingId: opts.headingId } : {}),
    anchor: { quote: opts.quote }
  }
  return `cmsrc1.${toBase64Url(JSON.stringify(payload))}`
}

// --- parsing a .docx archive -------------------------------------------------

/** Parse a `.docx` file's bytes, extracting all Level 3 blocks (and Level 4 cards) with their exact raw OOXML. */
export async function parseDocx(bytes: Uint8Array, docTitle?: string): Promise<ParsedDocx> {
  const { zip, docXml, stylesXml } = await openDocx(bytes)
  const styleMap = parseStyleHeadings(stylesXml)

  const customXml = (await zip.file('docProps/custom.xml')?.async('string')) ?? null
  const cmirDocId = extractCmirDocId(customXml)

  const bodyOpenMatch = docXml.match(/<w:body\b[^>]*>/)
  const bodyCloseIdx = docXml.lastIndexOf('</w:body>')
  if (!bodyOpenMatch || bodyOpenMatch.index === undefined || bodyCloseIdx < 0) {
    throw new Error("This .docx file doesn't have a valid document body.")
  }

  const beforeBody = docXml.slice(0, bodyOpenMatch.index)
  const bodyOpenTag = bodyOpenMatch[0]
  const bodyInner = docXml.slice(bodyOpenMatch.index + bodyOpenTag.length, bodyCloseIdx)
  const afterBody = docXml.slice(bodyCloseIdx + '</w:body>'.length)

  const elements = splitChildElements(bodyInner)
  const sectPrEl = [...elements].reverse().find((el) => el.tagName === 'w:sectPr')
  const sectPr = sectPrEl?.raw ?? ''

  const analyticStyles = new Set(readStyles(stylesXml).filter(isAnalyticStyle).map((s) => s.styleId))
  const isAnalytic = (pXml: string) => {
    const id = paragraphStyleId(pXml)
    return !!id && (analyticStyles.has(id) || /analytic/i.test(id))
  }

  // Annotate each body element with its heading level, analytic flag, and plain text when needed.
  const annotated = elements.map((el) => {
    if (el.tagName !== 'w:p') return { ...el, level: null as HeadingLevel | null, analytic: false, text: '' }
    const level = paragraphHeadingLevel(el.raw, styleMap)
    const analytic = level === null && isAnalytic(el.raw)
    const text = level || analytic ? extractParagraphText(el.raw) : ''
    return { ...el, level, analytic, text }
  })

  const blocks: ParsedBlock[] = []
  const cards: ParsedCard[] = []
  let currentPocket: string | undefined
  let currentHat: string | undefined

  for (let i = 0; i < annotated.length; i++) {
    const el = annotated[i]
    if (el.level === 1 && el.text) {
      currentPocket = el.text
      currentHat = undefined
    } else if (el.level === 2 && el.text) {
      currentHat = el.text
    } else if (el.level === 3 && el.text) {
      const slice: string[] = [el.raw]
      const tags: string[] = []
      for (let j = i + 1; j < annotated.length; j++) {
        const next = annotated[j]
        if (next.tagName === 'w:sectPr') break
        if (next.level !== null && next.level <= 3 && next.text) break
        slice.push(next.raw)
        // Include both card tags (Heading 4) and Analytic lines in block previews so analytic-only
        // blocks and opening thesis lines stay visible to block matching, while parsed.cards stays Heading 4 only.
        if ((next.level === 4 || next.analytic) && next.text && tags.length < MAX_TAGS_PER_BLOCK) {
          tags.push(next.text)
        }
      }
      const headingId = extractHeadingId(el.raw)
      const token = cmirDocId
        ? buildCardMirrorToken({ docId: cmirDocId, docTitle, headingId, quote: el.text })
        : undefined
      blocks.push({
        index: blocks.length,
        heading: el.text,
        ...(currentPocket ? { pocket: currentPocket } : {}),
        ...(currentHat ? { hat: currentHat } : {}),
        ...(tags.length ? { tags } : {}),
        ...(headingId ? { headingId } : {}),
        ...(token ? { token } : {}),
        elements: slice
      })
    } else if (el.level === 4 && el.text) {
      const slice: string[] = [el.raw]
      for (let j = i + 1; j < annotated.length; j++) {
        const next = annotated[j]
        if (next.tagName === 'w:sectPr') break
        if (next.level !== null && next.level <= 4 && next.text) break
        slice.push(next.raw)
      }
      cards.push({ tag: el.text, elements: slice })
    }
  }

  return {
    blocks,
    cards,
    stylesXml,
    ...(cmirDocId ? { cmirDocId } : {}),
    ...(docTitle ? { docTitle } : {}),
    beforeBody,
    bodyOpenTag,
    afterBody,
    sectPr
  }
}

/** Public summary of blocks in a `.docx` file (safe to send over IPC). */
export async function parseDocxBlockSummary(bytes: Uint8Array, docTitle?: string): Promise<BlockInfo[]> {
  const parsed = await parseDocx(bytes, docTitle)
  return parsed.blocks.map(({ index, heading, pocket, hat, tags, token }) => ({
    index,
    heading,
    ...(pocket ? { pocket } : {}),
    ...(hat ? { hat } : {}),
    ...(tags ? { tags } : {}),
    ...(token ? { token } : {})
  }))
}

// --- extracting flowable items from a Level 3 block --------------------------

interface StyleFlags {
  headings: Map<string, HeadingLevel>
  analyticStyles: Set<string>
  undertagStyles: Set<string>
  citeStyles: Set<string>
  boldStyles: Set<string>
  underlineStyles: Set<string>
}

const CITE_STYLE = /cite|13\s*pt\s*bold/i
const isHyperlinkStyle = (s: { styleId: string; name: string }) => /hyperlink/i.test(s.styleId) || /hyperlink/i.test(s.name)

function parseStyleFlags(stylesXml: string | null): StyleFlags {
  const styles = readStyles(stylesXml)
  const basedOn = basedOnMap(styles)
  const directBold = new Map<string, boolean>()
  const directUnderline = new Map<string, boolean>()
  for (const style of styles) {
    if (!style.rPr) continue
    const bold = toggle(style.rPr, 'w:b')
    if (bold !== null) directBold.set(style.styleId, bold)
    // Hyperlink styles underline URLs inside cites; don't treat URLs as underlined card text.
    const underline = style.rPr.match(/<w:u\b([^>]*)\/?>/)
    if (underline && !isHyperlinkStyle(style)) directUnderline.set(style.styleId, !/\bw:val="none"/i.test(underline[1]))
  }
  const trueIn = (map: Map<string, boolean>) => new Set([...map].flatMap(([id, on]) => (on ? [id] : [])))
  return {
    headings: parseStyleHeadings(stylesXml),
    analyticStyles: new Set(styles.filter(isAnalyticStyle).map((s) => s.styleId)),
    undertagStyles: new Set(styles.filter(isUndertagStyle).map((s) => s.styleId)),
    citeStyles: new Set(styles.filter((s) => CITE_STYLE.test(s.styleId) || CITE_STYLE.test(s.name)).map((s) => s.styleId)),
    boldStyles: trueIn(inheritStyles(directBold, basedOn)),
    underlineStyles: trueIn(inheritStyles(directUnderline, basedOn))
  }
}

function isAnalyticParagraph(pXml: string, analyticStyles: Set<string>): boolean {
  const styleId = paragraphStyleId(pXml)
  return !!styleId && (analyticStyles.has(styleId) || /analytic/i.test(styleId))
}

function isUndertagParagraph(pXml: string, undertagStyles: Set<string>): boolean {
  const styleId = paragraphStyleId(pXml)
  return !!styleId && (undertagStyles.has(styleId) || /undertag/i.test(styleId))
}

function isCiteParagraphStyle(pXml: string, citeStyles: Set<string>): boolean {
  const styleId = paragraphStyleId(pXml)
  return !!styleId && (citeStyles.has(styleId) || /cite/i.test(styleId))
}

function runIsBold(rPr: string, boldStyles: Set<string>): boolean {
  const explicit = toggle(rPr, 'w:b')
  if (explicit !== null) return explicit
  const style = runStyleId(rPr)
  if (!style) return false
  return boldStyles.has(style) || (boldStyles.size === 0 && /bold/i.test(style))
}

function runHasUnderline(rPr: string, underlineStyles: Set<string>): boolean {
  const style = runStyleId(rPr)
  if (style && /hyperlink/i.test(style)) return false
  const m = rPr.match(/<w:u\b([^>]*)\/?>/)
  if (m) return !/\bw:val="none"/i.test(m[1])
  if (!style) return false
  return underlineStyles.has(style)
}

function runHasCiteStyle(rPr: string, citeStyles: Set<string>): boolean {
  const id = runStyleId(rPr)
  if (!id) return false
  return citeStyles.has(id) || CITE_STYLE.test(id)
}

/** Plain-text author + year prefix (e.g. "Feng Chen 23. Associate Professor..."), used when a cite has no bolding. */
const PLAIN_CITE_PREFIX = /^([A-Z][^\n,;([—–-]{1,45}?\s+['’]?\d{2,4}\*?)(?=[\s.,;:([\u2013\u2014-]|$)/

interface ParagraphRunsInfo {
  text: string
  highlighted: string
  hasHighlight: boolean
  hasUnderline: boolean
  hasCiteRun: boolean
  hasBoldCite: boolean
  shortCite: string
}

function inspectParagraph(pXml: string, flags: StyleFlags): ParagraphRunsInfo {
  let full = ''
  let lit = ''
  let prevHi = false
  let hasHighlight = false
  let hasUnderline = false
  let hasCiteRun = false
  let boldAcc = ''
  let prevBold = false

  for (const { text, rPr } of readRuns(pXml)) {
    const hi = runHighlighted(rPr)
    const bold = runIsBold(rPr, flags.boldStyles)
    const cite = runHasCiteStyle(rPr, flags.citeStyles)
    const ul = runHasUnderline(rPr, flags.underlineStyles)

    full += text
    if (hi) {
      hasHighlight = true
      if (lit && !prevHi && !/\s$/.test(lit) && !/^\s/.test(text)) lit += ' '
      lit += text
      prevHi = true
    } else {
      prevHi = false
    }
    if (ul) hasUnderline = true
    if (cite) hasCiteRun = true

    if (bold || cite) {
      if (boldAcc && !prevBold && !/\s$/.test(boldAcc) && !/^\s/.test(text)) boldAcc += ' '
      boldAcc += text
      prevBold = true
    } else if (text.trim()) {
      prevBold = false
    }
  }

  const text = norm(full)
  const highlighted = norm(lit)
  const boldText = norm(boldAcc)
  // Verbatim / CardMirror cites bold the author & year (often via Style13ptBold), sometimes
  // after a non-bold first name ("Dr. Robert D. **Atkinson 25**") or across two spans ("**Barnett &** ... **Kappos 23**").
  const hasBoldCite =
    boldText.length > 0 && boldText.length <= 80 && (boldText.length < text.length || text.length <= 80)

  let shortCite = text
  if (hasBoldCite) {
    shortCite = boldText
  } else {
    const plainMatch = text.match(PLAIN_CITE_PREFIX)
    if (plainMatch) shortCite = norm(plainMatch[1])
  }

  return { text, highlighted, hasHighlight, hasUnderline, hasCiteRun, hasBoldCite, shortCite }
}

/** Find a block in a parsed `.docx` by index (preferred when heading matches) or heading text fallback. */
function findParsedBlock(blocks: ParsedBlock[], index: number, heading: string): ParsedBlock | undefined {
  const want = normKey(heading)
  if (index >= 0) {
    const atIndex = blocks[index]
    if (atIndex && (!want || normKey(atIndex.heading) === want)) return atIndex
  }
  if (want) {
    const byHeading = blocks.find((b) => normKey(b.heading) === want)
    if (byHeading) return byHeading
  }
  return index >= 0 ? blocks[index] : undefined
}

/** Return the inner XML of a single well-formed XML element, or empty string if self-closing. */
function unwrapElement(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.endsWith('/>')) return ''
  const start = trimmed.indexOf('>')
  const end = trimmed.lastIndexOf('</')
  return start >= 0 && end > start ? trimmed.slice(start + 1, end) : ''
}

/** Return `<w:p>` elements from a raw OOXML element (a paragraph, nested content control, or optionally a table). */
function extractParagraphXmls(raw: string, includeTables = true): string[] {
  if (/^<w:p(?:\s|>|\/)/.test(raw)) return [raw]
  if (/^<w:sdt(?:\s|>)/.test(raw)) {
    const out: string[] = []
    for (const child of splitChildElements(unwrapElement(raw))) {
      if (child.tagName !== 'w:sdtContent') continue
      for (const el of splitChildElements(unwrapElement(child.raw))) {
        out.push(...extractParagraphXmls(el.raw, includeTables))
      }
    }
    return out
  }
  if (includeTables && /^<w:tbl(?:\s|>)/.test(raw)) {
    const out: string[] = []
    for (const row of splitChildElements(unwrapElement(raw))) {
      if (row.tagName !== 'w:tr') continue
      for (const cell of splitChildElements(unwrapElement(row.raw))) {
        if (cell.tagName !== 'w:tc') continue
        for (const child of splitChildElements(unwrapElement(cell.raw))) {
          out.push(...extractParagraphXmls(child.raw, includeTables))
        }
      }
    }
    return out
  }
  return []
}

/** Year token inside a cite (e.g. "24", "'25", "2025"). */
const CITE_YEAR = /\b(?:19|20)\d{2}\b|['’]\d{2}\b|\b\d{2}\b/

function isStrongCite(p: { xml: string; info: ParagraphRunsInfo }, flags: StyleFlags): boolean {
  return (
    isCiteParagraphStyle(p.xml, flags.citeStyles) ||
    p.info.hasCiteRun ||
    (!p.info.hasHighlight && !p.info.hasUnderline && (p.info.hasBoldCite || PLAIN_CITE_PREFIX.test(p.info.text)))
  )
}

/** Separate a card's leading undertag and cite paragraphs (when present) from its evidence body and highlights. */
function extractCardBodyFromParagraphs(
  paragraphs: { xml: string; info: ParagraphRunsInfo }[],
  flags: StyleFlags,
  extraTagLines?: ReadonlySet<string>
): { cite: string | null; card?: CardText } {
  // Skip leading undertag paragraphs (styled as Undertag or matching lines 2..n of the cell's tag).
  let start = 0
  while (
    start < paragraphs.length &&
    (isUndertagParagraph(paragraphs[start].xml, flags.undertagStyles) ||
      (extraTagLines?.has(normKey(paragraphs[start].info.text)) ?? false))
  ) {
    start++
  }

  // If an unstyled undertag sits immediately before a clear cite paragraph, skip past it too.
  let rest = paragraphs.slice(start)
  if (
    rest.length >= 3 &&
    !isCiteParagraphStyle(rest[0].xml, flags.citeStyles) &&
    !rest[0].info.hasCiteRun &&
    !rest[0].info.hasHighlight &&
    !rest[0].info.hasUnderline &&
    !CITE_YEAR.test(rest[0].info.text) &&
    isStrongCite(rest[1], flags) &&
    (isCiteParagraphStyle(rest[1].xml, flags.citeStyles) ||
      rest[1].info.hasCiteRun ||
      CITE_YEAR.test(rest[1].info.text))
  ) {
    rest = rest.slice(1)
  }

  let cite: string | null = null
  let bodyParas = rest

  if (rest.length === 1) {
    const only = rest[0]
    if (isCiteParagraphStyle(only.xml, flags.citeStyles) || only.info.hasCiteRun) {
      cite = only.info.shortCite
      bodyParas = []
    }
  } else if (rest.length >= 2) {
    const first = rest[0]
    const citeLike =
      isStrongCite(first, flags) ||
      (!first.info.hasHighlight &&
        !first.info.hasUnderline &&
        first.info.text.length <= 120 &&
        !/^<</.test(first.info.text))
    if (citeLike) {
      cite = first.info.shortCite
      bodyParas = rest.slice(1)
    }
  }

  const rawBody = bodyParas
    .map((p) => p.info.text)
    .filter(Boolean)
    .join('\n')
  const rawHighlighted = bodyParas
    .map((p) => p.info.highlighted)
    .filter(Boolean)
    .join(' ')
  const body = rawBody.length > MAX_CARD_CHARS ? rawBody.slice(0, MAX_CARD_CHARS).trimEnd() : rawBody
  const highlighted =
    rawHighlighted.length > MAX_CARD_CHARS ? rawHighlighted.slice(0, MAX_CARD_CHARS).trimEnd() : rawHighlighted

  return {
    cite,
    ...(body ? { card: highlighted ? { body, highlighted } : { body } } : {})
  }
}

/**
 * Extract the flowable items (analytics and cards with tag, cite, body, and highlights)
 * inside one Level 3 block of a parsed `.docx` file.
 */
export function extractBlockContents(
  parsed: ParsedDocx,
  blockIndex: number,
  heading: string
): ReadBlockResult | null {
  const block = findParsedBlock(parsed.blocks, blockIndex, heading)
  if (!block) return null

  const flags = parseStyleFlags(parsed.stylesXml ?? null)
  const items: BlockContentItem[] = []

  const tokenFor = (quote: string, headingId?: string): string | undefined =>
    parsed.cmirDocId
      ? buildCardMirrorToken({ docId: parsed.cmirDocId, docTitle: parsed.docTitle, headingId, quote })
      : undefined

  interface PendingCard {
    tag: string
    headingId?: string
    paragraphs: { xml: string; info: ParagraphRunsInfo }[]
  }
  let card: PendingCard | null = null

  const flushCard = () => {
    if (!card) return
    const { tag, headingId, paragraphs } = card
    card = null

    const { cite, card: evidence } = extractCardBodyFromParagraphs(paragraphs, flags)
    const text = cite ? `${tag}\n${cite}` : tag
    const token = tokenFor(tag, headingId)
    items.push({
      text,
      ...(cite ? { cites: [tag.split('\n').length] } : {}),
      ...(evidence ? { card: evidence } : {}),
      ...(token ? { token } : {})
    })
  }

  // Skip element 0 (the Heading 3 block title itself).
  for (const raw of block.elements.slice(1)) {
    // Only flatten tables while inside an open card so layout/header tables don't turn into stray analytics.
    for (const pXml of extractParagraphXmls(raw, card !== null)) {
      const level = paragraphHeadingLevel(pXml, flags.headings)
      const analytic = isAnalyticParagraph(pXml, flags.analyticStyles)
      const info = inspectParagraph(pXml, flags)
      if (!info.text) continue

      if (level === 4 && !analytic) {
        flushCard()
        card = { tag: info.text, headingId: extractHeadingId(pXml), paragraphs: [] }
      } else if (analytic || !card) {
        flushCard()
        const token = tokenFor(info.text, extractHeadingId(pXml))
        items.push({ text: info.text, ...(token ? { token } : {}) })
      } else {
        card.paragraphs.push({ xml: pXml, info })
      }
    }
  }
  flushCard()

  return { blockIndex: block.index, heading: block.heading, items }
}

/** Parse a `.docx` file and extract every flowable item inside one Level 3 block. */
export async function parseDocxBlockItems(
  bytes: Uint8Array,
  blockIndex: number,
  heading: string,
  docTitle?: string
): Promise<ReadBlockResult | null> {
  const parsed = await parseDocx(bytes, docTitle)
  return extractBlockContents(parsed, blockIndex, heading)
}

/** Normalize a cite for comparison across straight/curly apostrophes (e.g. "Dagaev ’25" vs "Dagaev 25"). */
const citeKey = (text: string) => normKey(text).replace(/[‘’']/g, '')

const citesMatch = (a: string, b: string): boolean => {
  const ka = citeKey(a)
  const kb = citeKey(b)
  return Boolean(ka && kb && (ka === kb || ka.includes(kb) || kb.includes(ka)))
}

function readParsedCard(
  parsedCard: ParsedCard,
  flags: StyleFlags,
  extraTagLines?: ReadonlySet<string>
): { cite: string | null; card?: CardText; hasExtraTagMatch: boolean } {
  const paragraphs: { xml: string; info: ParagraphRunsInfo }[] = []
  for (const raw of parsedCard.elements.slice(1)) {
    let hitAnalytic = false
    for (const pXml of extractParagraphXmls(raw, true)) {
      if (isAnalyticParagraph(pXml, flags.analyticStyles)) {
        hitAnalytic = true
        break
      }
      const info = inspectParagraph(pXml, flags)
      if (info.text) paragraphs.push({ xml: pXml, info })
    }
    if (hitAnalytic) break
  }
  const hasExtraTagMatch = Boolean(
    extraTagLines &&
      extraTagLines.size > 0 &&
      paragraphs.slice(0, extraTagLines.size + 1).some((p) => extraTagLines.has(normKey(p.info.text)))
  )
  return { ...extractCardBodyFromParagraphs(paragraphs, flags, extraTagLines), hasExtraTagMatch }
}

/**
 * Find the ParsedCard matching `tag` (preserving newlines for folded undertags) and optional `cite`.
 * When `cite` is given, candidates whose extracted cite disagrees are rejected so generic tags
 * never return or splice another card's evidence.
 */
function findMatchingParsedCard(
  parsed: ParsedDocx,
  tag: string,
  cite: string | undefined,
  opts: { requireBody: boolean }
): { parsedCard: ParsedCard; card?: CardText } | null {
  const lines = tag
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const fullKey = normKey(lines.join(' '))
  const firstKey = normKey(lines[0] ?? '')
  if (!fullKey && !firstKey) return null

  const extraTagLines = new Set(lines.slice(1).map(normKey).filter(Boolean))
  const wantCite = cite ? citeKey(cite) : ''
  const flags = parseStyleFlags(parsed.stylesXml ?? null)

  const candidates = [
    ...parsed.cards.filter((c) => normKey(c.tag) === fullKey),
    ...(firstKey && firstKey !== fullKey ? parsed.cards.filter((c) => normKey(c.tag) === firstKey) : [])
  ]

  let uncitedFallback: { parsedCard: ParsedCard; card?: CardText } | null = null
  let uncitedCount = 0
  let noCiteFirst: { parsedCard: ParsedCard; card?: CardText } | null = null
  for (const parsedCard of candidates) {
    const { cite: foundCite, card, hasExtraTagMatch } = readParsedCard(parsedCard, flags, extraTagLines)
    if (opts.requireBody && !card) continue
    if (!wantCite) {
      if (extraTagLines.size === 0 || hasExtraTagMatch) return { parsedCard, card }
      if (!noCiteFirst) noCiteFirst = { parsedCard, card }
      continue
    }
    if (foundCite) {
      if (citesMatch(foundCite, wantCite)) return { parsedCard, card }
    } else {
      uncitedCount++
      if (uncitedCount === 1) uncitedFallback = { parsedCard, card }
    }
  }
  return wantCite ? (uncitedCount === 1 ? uncitedFallback : null) : noCiteFirst
}

/**
 * Look up a card's evidence (body + optional highlighted text) by its tag (and optional cite)
 * inside a parsed `.docx` file. Used as an on-demand fallback for Cmd+E when a flow cell
 * arrived without stored card evidence.
 */
export function extractCardFromDocx(parsed: ParsedDocx, tag: string, cite?: string): CardText | null {
  return findMatchingParsedCard(parsed, tag, cite, { requireBody: true })?.card ?? null
}

/** Parse a `.docx` file and look up one card's evidence by tag (and optional cite). */
export async function parseDocxCard(bytes: Uint8Array, tag: string, cite?: string): Promise<CardText | null> {
  const parsed = await parseDocx(bytes)
  return extractCardFromDocx(parsed, tag, cite)
}

/**
 * Resolve a CardMirror `cmsrc1.` jump token for a block header or item inside a `.docx` file.
 * Returns null if the `.docx` doesn't carry CardMirror's `cmirDocId` or the target isn't found.
 */
export async function findJumpTokenInDocx(
  bytes: Uint8Array,
  docTitle: string,
  target: BlockJumpTarget
): Promise<string | null> {
  const parsed = await parseDocx(bytes, docTitle)
  if (!parsed.cmirDocId) return null

  if (target.heading || typeof target.blockIndex === 'number') {
    const block = findParsedBlock(parsed.blocks, target.blockIndex ?? -1, target.heading ?? '')
    if (block?.token) return block.token
  }

  const firstLine = target.text?.split('\n')[0]?.trim()
  if (firstLine) {
    const want = normKey(firstLine)
    for (const block of parsed.blocks) {
      for (const raw of block.elements) {
        if (!/^<w:p\b/.test(raw)) continue
        const text = extractParagraphText(raw)
        if (text && normKey(text) === want) {
          return buildCardMirrorToken({
            docId: parsed.cmirDocId,
            docTitle,
            headingId: extractHeadingId(raw),
            quote: text
          })
        }
      }
    }
  }

  return null
}

// --- building a new speech .docx ---------------------------------------------

function headingParagraph(level: HeadingLevel, text: string): string {
  const styleId = `Heading${level}`
  return `<w:p><w:pPr><w:pStyle w:val="${styleId}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
}

function normalParagraph(text: string, opts?: { bold?: boolean }): string {
  const rPr = opts?.bold ? '<w:rPr><w:b/></w:rPr>' : ''
  return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
}

/** A plain-text flow argument exported in CardMirror's Analytic paragraph style. */
function analyticParagraph(text: string, styleId: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="${escapeXml(styleId)}"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
}

/** Each non-blank line of a cell as its own analytic paragraph. */
const analyticParagraphs = (text: string, styleId: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => analyticParagraph(line, styleId))

/**
 * Render a card body paragraph with highlighted phrases marked in Verbatim style
 * (yellow highlight + bold + underline) when `highlighted` text is available.
 */
function cardBodyParagraph(paragraph: string, highlighted?: string): string {
  if (!highlighted) return normalParagraph(paragraph)

  // Walk the highlighted words sequentially across the paragraph so repeated words match in order.
  const words = highlighted.split(/\s+/).filter(Boolean)
  if (words.length === 0) return normalParagraph(paragraph)

  // Split paragraph into runs of whitespace and non-whitespace tokens.
  const tokens = paragraph.split(/(\s+)/)
  const isLit: boolean[] = tokens.map(() => false)
  let wi = 0
  for (let i = 0; i < tokens.length && wi < words.length; i++) {
    const tok = tokens[i]
    if (!tok || /^\s+$/.test(tok)) continue
    if (tok.toLowerCase() === words[wi].toLowerCase()) {
      isLit[i] = true
      wi++
    }
  }

  // Light up single whitespace tokens sitting between two lit words so the highlight looks continuous.
  for (let i = 1; i < tokens.length - 1; i++) {
    if (/^\s+$/.test(tokens[i]) && isLit[i - 1] && isLit[i + 1]) isLit[i] = true
  }

  // Merge consecutive tokens with the same highlight state into runs.
  const runs: string[] = []
  let i = 0
  while (i < tokens.length) {
    const lit = isLit[i]
    let chunk = tokens[i]
    i++
    while (i < tokens.length && isLit[i] === lit) {
      chunk += tokens[i]
      i++
    }
    if (!chunk) continue
    const rPr = lit ? '<w:rPr><w:b/><w:u w:val="single"/><w:highlight w:val="yellow"/></w:rPr>' : ''
    runs.push(`<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(chunk)}</w:t></w:r>`)
  }
  return `<w:p>${runs.join('')}</w:p>`
}

function cardmirrorFallbackElements(item: Extract<ExportItem, { kind: 'cardmirror' }>, analyticStyleId: string): string[] {
  if (item.card) {
    const { tag, cite } = splitCites(item.text, item.cites)
    const out: string[] = []
    if (tag) out.push(headingParagraph(4, tag))
    if (cite) out.push(normalParagraph(cite, { bold: true }))
    for (const para of item.card.body.split('\n').filter((p) => p.trim())) {
      out.push(cardBodyParagraph(para, item.card.highlighted))
    }
    return out
  }
  if (item.heading) {
    return [headingParagraph(3, norm(item.text))]
  }
  return analyticParagraphs(item.text, analyticStyleId)
}

// --- relationship merging across multiple source .docx files -----------------

interface RelEntry {
  id: string
  type: string
  target: string
  targetMode?: string
}

function parseRels(relsXml: string): RelEntry[] {
  const out: RelEntry[] = []
  const re = /<Relationship\b([^>]*)\/?>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(relsXml)) !== null) {
    const attrs = m[1]
    const id = attrs.match(/\bId="([^"]+)"/)?.[1]
    const type = attrs.match(/\bType="([^"]+)"/)?.[1]
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1]
    const targetMode = attrs.match(/\bTargetMode="([^"]+)"/)?.[1]
    if (id && type && target) out.push({ id, type, target, targetMode })
  }
  return out
}

function nextRelId(used: Set<string>): string {
  for (let n = 1; ; n++) {
    const id = `rId${n}`
    if (!used.has(id)) {
      used.add(id)
      return id
    }
  }
}

/**
 * When splicing XML from a secondary `.docx` (not the base archive), copy any referenced
 * external hyperlink relationships into the base archive's rels and rewrite their `r:id`s.
 */
function remapExternalRels(
  elements: string[],
  sourceRels: Map<string, RelEntry>,
  baseUsedIds: Set<string>,
  addedRels: RelEntry[],
  remapCache: Map<string, string>
): string[] {
  return elements.map((xml) =>
    xml.replace(/\br:id="([^"]+)"/g, (full, oldId: string) => {
      const existing = remapCache.get(oldId)
      if (existing) return `r:id="${existing}"`
      const rel = sourceRels.get(oldId)
      if (!rel || rel.targetMode !== 'External') return full
      const freshId = nextRelId(baseUsedIds)
      remapCache.set(oldId, freshId)
      addedRels.push({ ...rel, id: freshId })
      return `r:id="${freshId}"`
    })
  )
}

function appendRelsXml(relsXml: string, added: RelEntry[]): string {
  if (added.length === 0) return relsXml
  const idx = relsXml.lastIndexOf('</Relationships>')
  if (idx < 0) return relsXml
  const tags = added
    .map(
      (r) =>
        `<Relationship Id="${escapeXml(r.id)}" Type="${escapeXml(r.type)}" Target="${escapeXml(r.target)}"${r.targetMode ? ` TargetMode="${escapeXml(r.targetMode)}"` : ''}/>`
    )
    .join('')
  return relsXml.slice(0, idx) + tags + relsXml.slice(idx)
}

// --- minimal standalone Verbatim-compatible .docx template -------------------

function createMinimalDocx(): { zip: JSZip; parsed: ParsedDocx; relsXml: string } {
  const zip = new JSZip()

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="36"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="30"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="180" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="26"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="140" w:after="40"/><w:outlineLvl w:val="3"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/></w:rPr>
  </w:style>
  ${ANALYTIC_STYLE_XML}
</w:styles>`

  const beforeBody = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
  const bodyOpenTag = '<w:body>'
  const sectPr = '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>'
  const afterBody = '</w:document>'

  zip.file('[Content_Types].xml', contentTypes)
  zip.file('_rels/.rels', rootRels)
  zip.file('word/_rels/document.xml.rels', relsXml)
  zip.file('word/styles.xml', stylesXml)

  return {
    zip,
    parsed: { blocks: [], cards: [], beforeBody, bodyOpenTag, afterBody, sectPr },
    relsXml
  }
}

// --- speech exporter ---------------------------------------------------------

interface LoadedSource {
  path: string
  bytes: Uint8Array
  parsed: ParsedDocx
  rels: Map<string, RelEntry>
  relsXml: string
}

export interface BuiltSpeechDocx {
  bytes: Uint8Array
  itemCount: number
  missingBlocks: number
}

/**
 * Assemble a new `.docx` speech document containing every cell argument and CardMirror/blockfile
 * source insertion in exact order.
 */
export async function buildSpeechDocx(
  req: ExportSpeechRequest,
  loadFile: (path: string) => Promise<Uint8Array | null>
): Promise<BuiltSpeechDocx> {
  // Collect all unique .docx paths referenced by sections or block items.
  const paths = new Set<string>()
  for (const section of req.sections) {
    if (section.attachedPath) paths.add(section.attachedPath)
    for (const item of section.items) {
      if (item.kind === 'block') paths.add(item.docPath)
      else if (item.kind === 'cardmirror' && item.attachedPath) paths.add(item.attachedPath)
    }
  }

  const loaded = new Map<string, LoadedSource>()
  for (const path of paths) {
    const bytes = await loadFile(path)
    if (!bytes) continue
    try {
      const zip = await JSZip.loadAsync(bytes)
      const parsed = await parseDocx(bytes)
      const relsXml = (await zip.file('word/_rels/document.xml.rels')?.async('string')) ?? ''
      const rels = new Map(parseRels(relsXml).map((r) => [r.id, r]))
      loaded.set(path, { path, bytes, parsed, rels, relsXml })
    } catch {
      // Missing or invalid source file: handled gracefully below as missingBlocks.
    }
  }

  // Use the first loaded attached .docx as the base archive so Verbatim styles and theme come along.
  const firstSource = loaded.values().next().value as LoadedSource | undefined
  let baseZip: JSZip
  let baseParsed: ParsedDocx
  let baseRelsXml: string
  let basePath: string | null = null

  if (firstSource) {
    baseZip = await JSZip.loadAsync(firstSource.bytes)
    baseParsed = firstSource.parsed
    baseRelsXml = firstSource.relsXml
    basePath = firstSource.path
  } else {
    const minimal = createMinimalDocx()
    baseZip = minimal.zip
    baseParsed = minimal.parsed
    baseRelsXml = minimal.relsXml
  }

  const baseStylesXml = (await baseZip.file('word/styles.xml')?.async('string')) ?? null
  const { styleId: analyticStyleId, stylesXml: updatedStylesXml } = ensureAnalyticStyle(baseStylesXml)
  if (updatedStylesXml && updatedStylesXml !== baseStylesXml) {
    baseZip.file('word/styles.xml', updatedStylesXml)
  }

  const baseUsedRelIds = new Set(parseRels(baseRelsXml).map((r) => r.id))
  const addedRels: RelEntry[] = []
  const remapByPath = new Map<string, Map<string, string>>()

  const spliceFrom = (src: LoadedSource, elements: string[]): string[] => {
    if (src.path === basePath) return elements
    let cache = remapByPath.get(src.path)
    if (!cache) {
      cache = new Map()
      remapByPath.set(src.path, cache)
    }
    return remapExternalRels(elements, src.rels, baseUsedRelIds, addedRels, cache)
  }

  const bodyElements: string[] = []
  let itemCount = 0
  let missingBlocks = 0

  for (const section of req.sections) {
    if (section.items.length === 0) continue
    bodyElements.push(headingParagraph(2, section.hat || `${section.flowName} — ${req.speech}`))

    for (const item of section.items) {
      itemCount++
      if (item.kind === 'block') {
        const src = loaded.get(item.docPath)
        const block = src ? findParsedBlock(src.parsed.blocks, item.blockIndex, item.heading) : undefined
        if (src && block) {
          bodyElements.push(...spliceFrom(src, block.elements))
        } else {
          missingBlocks++
          bodyElements.push(headingParagraph(3, item.heading))
        }
      } else if (item.kind === 'cardmirror') {
        const src = item.attachedPath ? loaded.get(item.attachedPath) : undefined
        let spliced: string[] | null = null
        if (src) {
          if (item.heading) {
            const match = src.parsed.blocks.find((b) => normKey(b.heading) === normKey(item.text))
            if (match) spliced = spliceFrom(src, match.elements)
          } else {
            const lookupTag = nonCiteText(item.text, item.cites)
            const { cite } = splitCites(item.text, item.cites)
            const matched = lookupTag
              ? findMatchingParsedCard(src.parsed, lookupTag, cite || undefined, { requireBody: false })
              : null
            if (matched) spliced = spliceFrom(src, matched.parsedCard.elements)
          }
        }
        bodyElements.push(...(spliced ?? cardmirrorFallbackElements(item, analyticStyleId)))
      } else {
        bodyElements.push(...analyticParagraphs(item.text, analyticStyleId))
      }
    }
  }

  const finalDocXml =
    baseParsed.beforeBody +
    baseParsed.bodyOpenTag +
    bodyElements.join('') +
    baseParsed.sectPr +
    '</w:body>' +
    baseParsed.afterBody

  baseZip.file('word/document.xml', finalDocXml)
  if (addedRels.length > 0 && baseRelsXml) {
    baseZip.file('word/_rels/document.xml.rels', appendRelsXml(baseRelsXml, addedRels))
  }

  const bytes = await baseZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  return { bytes, itemCount, missingBlocks }
}
