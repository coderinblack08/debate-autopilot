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

const norm = (text: string) => text.replace(/\s+/g, ' ').trim()
const normKey = (text: string) => norm(text).toLowerCase()

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
          const code = Number.parseInt(entity.slice(2), 16)
          return Number.isFinite(code) ? String.fromCodePoint(code) : m
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10)
          return Number.isFinite(code) ? String.fromCodePoint(code) : m
        }
        return m
    }
  })
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// --- XML scanning ------------------------------------------------------------

interface XmlElement {
  tagName: string
  raw: string
}

/**
 * Advance past an XML tag starting at `start` (which points at `<`), respecting quoted attribute values.
 * Returns the index immediately after `>`, plus the tag name, whether it's a closing tag, and whether it's self-closing.
 */
function readTag(xml: string, start: number): { end: number; name: string; closing: boolean; selfClosing: boolean } {
  let i = start + 1
  const closing = xml[i] === '/'
  if (closing) i++
  const nameStart = i
  while (i < xml.length && !/[\s/>]/.test(xml[i])) i++
  const name = xml.slice(nameStart, i)

  let quote: string | null = null
  while (i < xml.length) {
    const ch = xml[i]
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      const selfClosing = !closing && xml[i - 1] === '/'
      return { end: i + 1, name, closing, selfClosing }
    }
    i++
  }
  return { end: xml.length, name, closing, selfClosing: false }
}

/**
 * Split the interior of `<w:body>...</w:body>` into its exact top-level child XML elements,
 * preserving every byte of raw OOXML inside each child.
 */
export function splitBodyElements(bodyInner: string): XmlElement[] {
  const out: XmlElement[] = []
  let i = 0
  const n = bodyInner.length

  while (i < n) {
    const lt = bodyInner.indexOf('<', i)
    if (lt < 0) break

    // Skip comments, CDATA, and processing instructions outside elements.
    if (bodyInner.startsWith('<!--', lt)) {
      const end = bodyInner.indexOf('-->', lt + 4)
      i = end < 0 ? n : end + 3
      continue
    }
    if (bodyInner.startsWith('<![CDATA[', lt)) {
      const end = bodyInner.indexOf(']]>', lt + 9)
      i = end < 0 ? n : end + 3
      continue
    }
    if (bodyInner.startsWith('<?', lt)) {
      const end = bodyInner.indexOf('?>', lt + 2)
      i = end < 0 ? n : end + 2
      continue
    }

    const open = readTag(bodyInner, lt)
    if (open.closing) {
      i = open.end
      continue
    }
    if (open.selfClosing) {
      out.push({ tagName: open.name, raw: bodyInner.slice(lt, open.end) })
      i = open.end
      continue
    }

    // Walk until the matching closing tag at depth 0.
    let depth = 1
    let pos = open.end
    while (pos < n && depth > 0) {
      const next = bodyInner.indexOf('<', pos)
      if (next < 0) {
        pos = n
        break
      }
      if (bodyInner.startsWith('<!--', next)) {
        const end = bodyInner.indexOf('-->', next + 4)
        pos = end < 0 ? n : end + 3
        continue
      }
      if (bodyInner.startsWith('<![CDATA[', next)) {
        const end = bodyInner.indexOf(']]>', next + 9)
        pos = end < 0 ? n : end + 3
        continue
      }
      const tag = readTag(bodyInner, next)
      if (tag.name === open.name) {
        if (tag.closing) depth--
        else if (!tag.selfClosing) depth++
      }
      pos = tag.end
    }

    out.push({ tagName: open.name, raw: bodyInner.slice(lt, pos) })
    i = pos
  }

  return out
}

// --- styles & heading detection ----------------------------------------------

type HeadingLevel = 1 | 2 | 3 | 4

function headingLevelFromName(name: string): HeadingLevel | null {
  const s = name.trim().toLowerCase().replace(/[\s_-]+/g, '')
  if (s === 'heading1' || s === 'pocket') return 1
  if (s === 'heading2' || s === 'hat') return 2
  if (s === 'heading3' || s === 'block') return 3
  if (s === 'heading4' || s === 'tag') return 4
  return null
}

function headingLevelFromOutline(val: string): HeadingLevel | null {
  const n = Number.parseInt(val, 10)
  if (n >= 0 && n <= 3) return (n + 1) as HeadingLevel
  return null
}

const ANALYTIC_STYLE_XML = `<w:style w:type="paragraph" w:styleId="Analytic">
    <w:name w:val="Analytic"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="80" w:after="40"/><w:outlineLvl w:val="3"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="22"/></w:rPr>
  </w:style>`

/**
 * Find an existing CardMirror / Verbatim analytic paragraph style in `word/styles.xml`
 * (any paragraph style whose id or name contains "analytic", case-insensitive).
 */
export function findAnalyticStyleId(stylesXml: string | null): string | null {
  if (!stylesXml) return null
  const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g
  let m: RegExpExecArray | null
  while ((m = styleRe.exec(stylesXml)) !== null) {
    const attrs = m[1]
    if (!/\bw:type="paragraph"/.test(attrs)) continue
    const idMatch = attrs.match(/\bw:styleId="([^"]+)"/)
    if (!idMatch) continue
    const styleId = decodeXmlEntities(idMatch[1])
    const nameMatch = m[2].match(/<w:name\b[^>]*\bw:val="([^"]+)"/)
    const name = nameMatch ? decodeXmlEntities(nameMatch[1]) : ''
    if (/analytic/i.test(styleId) || /analytic/i.test(name)) return styleId
  }
  return null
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
  const direct = new Map<string, HeadingLevel>()
  const basedOn = new Map<string, string>()

  if (stylesXml) {
    const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g
    let m: RegExpExecArray | null
    while ((m = styleRe.exec(stylesXml)) !== null) {
      const attrs = m[1]
      const inner = m[2]
      const idMatch = attrs.match(/\bw:styleId="([^"]+)"/)
      if (!idMatch) continue
      const styleId = decodeXmlEntities(idMatch[1])

      const outlineMatch = inner.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
      const nameMatch = inner.match(/<w:name\b[^>]*\bw:val="([^"]+)"/)
      const name = nameMatch ? decodeXmlEntities(nameMatch[1]) : ''

      // CardMirror analytics may carry outlineLvl 3 or basedOn Heading4, but they are analytics, not card tags.
      if (/analytic/i.test(styleId) || /analytic/i.test(name)) continue

      const baseMatch = inner.match(/<w:basedOn\b[^>]*\bw:val="([^"]+)"/)
      if (baseMatch) basedOn.set(styleId, decodeXmlEntities(baseMatch[1]))

      const level =
        (outlineMatch ? headingLevelFromOutline(outlineMatch[1]) : null) ??
        (name ? headingLevelFromName(name) : null) ??
        headingLevelFromName(styleId)
      if (level) direct.set(styleId, level)
    }
  }

  const resolved = new Map<string, HeadingLevel>(direct)
  const resolve = (id: string, seen = new Set<string>()): HeadingLevel | null => {
    if (resolved.has(id)) return resolved.get(id)!
    if (seen.has(id)) return null
    seen.add(id)
    const parent = basedOn.get(id)
    const level = (parent ? resolve(parent, seen) : null) ?? headingLevelFromName(id)
    if (level) resolved.set(id, level)
    return level
  }
  for (const id of basedOn.keys()) resolve(id)
  return resolved
}

/** Determine a `<w:p>` element's heading level (1–4), or null if it's normal text. */
function paragraphHeadingLevel(pXml: string, styleMap: Map<string, HeadingLevel>): HeadingLevel | null {
  const pPrMatch = pXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/)
  if (!pPrMatch) return null
  const pPr = pPrMatch[1]

  const outlineMatch = pPr.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
  if (outlineMatch) {
    const lvl = headingLevelFromOutline(outlineMatch[1])
    if (lvl) return lvl
  }

  const styleMatch = pPr.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)
  if (styleMatch) {
    const styleId = decodeXmlEntities(styleMatch[1])
    return styleMap.get(styleId) ?? headingLevelFromName(styleId)
  }
  return null
}

/** Extract visible plain text from a `<w:p>` element, skipping tracked deletions (`<w:del>`). */
export function extractParagraphText(pXml: string): string {
  const withoutDel = pXml.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')
  let out = ''
  const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(withoutDel)) !== null) {
    if (m[1] !== undefined) out += decodeXmlEntities(m[1])
    else out += ' '
  }
  return norm(out)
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
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new Error("This file isn't a valid .docx document.")
  }

  const docFile = zip.file('word/document.xml')
  if (!docFile) throw new Error("This .docx file is missing word/document.xml.")
  const docXml = await docFile.async('string')

  const stylesFile = zip.file('word/styles.xml')
  const stylesXml = stylesFile ? await stylesFile.async('string') : null
  const styleMap = parseStyleHeadings(stylesXml)

  const customFile = zip.file('docProps/custom.xml')
  const customXml = customFile ? await customFile.async('string') : null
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

  const elements = splitBodyElements(bodyInner)
  const sectPrEl = [...elements].reverse().find((el) => el.tagName === 'w:sectPr')
  const sectPr = sectPrEl?.raw ?? ''

  // Annotate each body element with its heading level and plain text if it's a paragraph.
  const annotated = elements.map((el) => {
    if (el.tagName !== 'w:p') return { ...el, level: null as HeadingLevel | null, text: '' }
    const level = paragraphHeadingLevel(el.raw, styleMap)
    const text = level ? extractParagraphText(el.raw) : ''
    return { ...el, level, text }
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
        if (next.level === 4 && next.text && tags.length < MAX_TAGS_PER_BLOCK) {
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
  citeStyles: Set<string>
  boldStyles: Set<string>
  underlineStyles: Set<string>
}

function parseStyleFlags(stylesXml: string | null): StyleFlags {
  const headings = parseStyleHeadings(stylesXml)
  const analyticStyles = new Set<string>()
  const citeStyles = new Set<string>()
  const directBold = new Map<string, boolean>()
  const directUnderline = new Map<string, boolean>()
  const basedOn = new Map<string, string>()

  if (stylesXml) {
    const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g
    let m: RegExpExecArray | null
    while ((m = styleRe.exec(stylesXml)) !== null) {
      const idMatch = m[1].match(/\bw:styleId="([^"]+)"/)
      if (!idMatch) continue
      const styleId = decodeXmlEntities(idMatch[1])
      const inner = m[2]
      const nameMatch = inner.match(/<w:name\b[^>]*\bw:val="([^"]+)"/)
      const name = nameMatch ? decodeXmlEntities(nameMatch[1]) : ''
      if (/analytic/i.test(styleId) || /analytic/i.test(name)) analyticStyles.add(styleId)
      if (/cite|13\s*pt\s*bold/i.test(styleId) || /cite|13\s*pt\s*bold/i.test(name)) citeStyles.add(styleId)

      const baseMatch = inner.match(/<w:basedOn\b[^>]*\bw:val="([^"]+)"/)
      if (baseMatch) basedOn.set(styleId, decodeXmlEntities(baseMatch[1]))

      const rPr = inner.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1]
      if (rPr) {
        const bMatch = rPr.match(/<w:b\b([^>]*)\/?>/)
        if (bMatch) directBold.set(styleId, !/\bw:val="(?:0|false|off)"/i.test(bMatch[1]))

        // Hyperlink styles underline URLs inside cites; don't treat URLs as underlined card text.
        if (!/hyperlink/i.test(styleId) && !/hyperlink/i.test(name)) {
          const uMatch = rPr.match(/<w:u\b([^>]*)\/?>/)
          if (uMatch) directUnderline.set(styleId, !/\bw:val="none"/i.test(uMatch[1]))
        }
      }
    }
  }

  const resolveFlag = (direct: Map<string, boolean>): Set<string> => {
    const cache = new Map<string, boolean>()
    const resolve = (id: string, seen = new Set<string>()): boolean => {
      if (cache.has(id)) return cache.get(id)!
      if (direct.has(id)) {
        const val = direct.get(id)!
        cache.set(id, val)
        return val
      }
      if (seen.has(id)) return false
      seen.add(id)
      const parent = basedOn.get(id)
      const val = parent ? resolve(parent, seen) : false
      cache.set(id, val)
      return val
    }
    const ids = new Set<string>([...direct.keys(), ...basedOn.keys()])
    const out = new Set<string>()
    for (const id of ids) {
      if (resolve(id)) out.add(id)
    }
    return out
  }

  return {
    headings,
    analyticStyles,
    citeStyles,
    boldStyles: resolveFlag(directBold),
    underlineStyles: resolveFlag(directUnderline)
  }
}

function paragraphStyleId(pXml: string): string | null {
  const pPrMatch = pXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/)
  if (!pPrMatch) return null
  const styleMatch = pPrMatch[1].match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)
  return styleMatch ? decodeXmlEntities(styleMatch[1]) : null
}

function isAnalyticParagraph(pXml: string, analyticStyles: Set<string>): boolean {
  const styleId = paragraphStyleId(pXml)
  return !!styleId && (analyticStyles.has(styleId) || /analytic/i.test(styleId))
}

function isCiteParagraphStyle(pXml: string, citeStyles: Set<string>): boolean {
  const styleId = paragraphStyleId(pXml)
  return !!styleId && (citeStyles.has(styleId) || /cite/i.test(styleId))
}

function runStyleId(rPr: string): string | null {
  const m = rPr.match(/<w:rStyle\b[^>]*\bw:val="([^"]+)"/)
  return m ? decodeXmlEntities(m[1]) : null
}

function runHasHighlight(rPr: string): boolean {
  const m = rPr.match(/<w:highlight\b[^>]*\bw:val="([^"]+)"/)
  return !!m && m[1].toLowerCase() !== 'none'
}

function runIsBold(rPr: string, boldStyles: Set<string>): boolean {
  const m = rPr.match(/<w:b\b([^>]*)\/?>/)
  if (m) return !/\bw:val="(?:0|false|off)"/i.test(m[1])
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
  return citeStyles.has(id) || /cite|13\s*pt\s*bold/i.test(id)
}

function extractRunText(rXml: string): string {
  let out = ''
  const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(rXml)) !== null) {
    if (m[1] !== undefined) out += decodeXmlEntities(m[1])
    else out += ' '
  }
  return out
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
  const withoutDel = pXml.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')
  const runRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g
  let full = ''
  let lit = ''
  let prevHi = false
  let hasHighlight = false
  let hasUnderline = false
  let hasCiteRun = false
  let boldAcc = ''
  let prevBold = false

  let m: RegExpExecArray | null
  while ((m = runRe.exec(withoutDel)) !== null) {
    const inner = m[1]
    const text = extractRunText(inner)
    if (!text) continue
    const rPr = inner.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1] ?? ''
    const hi = runHasHighlight(rPr)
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

    let cite: string | null = null
    let bodyParas = paragraphs

    if (paragraphs.length === 1) {
      const only = paragraphs[0]
      if (isCiteParagraphStyle(only.xml, flags.citeStyles) || only.info.hasCiteRun) {
        cite = only.info.shortCite
        bodyParas = []
      }
    } else if (paragraphs.length >= 2) {
      const first = paragraphs[0]
      const citeLike =
        isCiteParagraphStyle(first.xml, flags.citeStyles) ||
        first.info.hasCiteRun ||
        (!first.info.hasHighlight &&
          !first.info.hasUnderline &&
          (first.info.hasBoldCite ||
            PLAIN_CITE_PREFIX.test(first.info.text) ||
            (first.info.text.length <= 120 && !/^<</.test(first.info.text))))
      if (citeLike) {
        cite = first.info.shortCite
        bodyParas = paragraphs.slice(1)
      }
    }

    const body = bodyParas
      .map((p) => p.info.text)
      .filter(Boolean)
      .join('\n')
    const highlighted = bodyParas
      .map((p) => p.info.highlighted)
      .filter(Boolean)
      .join(' ')

    const hasBody = body.length > 0 && body.length <= MAX_CARD_CHARS
    const text = cite ? `${tag}\n${cite}` : tag
    const token = tokenFor(tag, headingId)
    items.push({
      text,
      ...(cite ? { cites: [tag.split('\n').length] } : {}),
      ...(hasBody ? { card: { body, ...(highlighted ? { highlighted } : {}) } } : {}),
      ...(token ? { token } : {})
    })
  }

  // Skip element 0 (the Heading 3 block title itself).
  for (const raw of block.elements.slice(1)) {
    if (!/^<w:p\b/.test(raw)) continue
    const level = paragraphHeadingLevel(raw, flags.headings)
    const analytic = isAnalyticParagraph(raw, flags.analyticStyles)
    const info = inspectParagraph(raw, flags)
    if (!info.text) continue

    if (level === 4 && !analytic) {
      flushCard()
      card = { tag: info.text, headingId: extractHeadingId(raw), paragraphs: [] }
    } else if (analytic || !card) {
      flushCard()
      const token = tokenFor(info.text, extractHeadingId(raw))
      items.push({ text: info.text, ...(token ? { token } : {}) })
    } else {
      card.paragraphs.push({ xml: raw, info })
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
    const lines = item.text.split('\n')
    const citeSet = new Set(item.cites ?? [])
    const tag = lines.filter((_, idx) => !citeSet.has(idx)).join(' ').trim()
    const cite = lines.filter((_, idx) => citeSet.has(idx)).join(' ').trim()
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
  return item.text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => analyticParagraph(line, analyticStyleId))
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

  const findBlock = (src: LoadedSource, index: number, heading: string): ParsedBlock | undefined => {
    const want = normKey(heading)
    const atIndex = src.parsed.blocks[index]
    if (atIndex && normKey(atIndex.heading) === want) return atIndex
    return src.parsed.blocks.find((b) => normKey(b.heading) === want) ?? atIndex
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
        const block = src ? findBlock(src, item.blockIndex, item.heading) : undefined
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
            const lines = item.text.split('\n')
            const citeSet = new Set(item.cites ?? [])
            const tag = norm(lines.filter((_, idx) => !citeSet.has(idx)).join(' '))
            const match = tag ? src.parsed.cards.find((c) => normKey(c.tag) === normKey(tag)) : undefined
            if (match) spliced = spliceFrom(src, match.elements)
          }
        }
        bodyElements.push(...(spliced ?? cardmirrorFallbackElements(item, analyticStyleId)))
      } else {
        const lines = item.text
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
        for (const line of lines) bodyElements.push(analyticParagraph(line, analyticStyleId))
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
