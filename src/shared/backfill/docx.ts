/**
 * Pure `.docx` speech-document parser for CardMirror / Verbatim / Word files.
 *
 * Works in both Electron's main process and the browser preview (uses only JSZip).
 *
 * Verbatim / CardMirror `.docx` hierarchy:
 *   Heading 1 (outlineLvl 0) = Pocket
 *   Heading 2 (outlineLvl 1) = Hat
 *   Heading 3 (outlineLvl 2) = Block
 *   Heading 4 (outlineLvl 3) = Tag (card header)
 *   Analytic style           = CardMirror / Verbatim analytic (often carries outlineLvl 3,
 *                              so style name/id is checked before outlineLvl)
 *   Cite style / leading bold author+year right after Tag = card cite
 *   Normal paragraphs after Tag/Cite = card body (with `<w:highlight>` / `<w:shd>` preserved)
 */
import JSZip from 'jszip'
import type { DocResult } from '../document'
import type { ParsedSpeech, SpeechBlock } from './types'

/** Matches cardmirror.ts and the main process's limit on what Claude will extend. */
const MAX_CARD_CHARS = 50_000
const MAX_CITE_CHARS = 90
const MAX_DOCX_BYTES = 50 * 1024 * 1024

type HeadingLevel = 1 | 2 | 3 | 4
type StyleRole = 'analytic' | 'undertag' | 'cite'

const norm = (text: string) => text.replace(/\s+/g, ' ').trim()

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

// --- XML scanning ------------------------------------------------------------

interface XmlElement {
  tagName: string
  raw: string
}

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

/** Split an XML fragment into its top-level child elements. */
function splitChildElements(xml: string): XmlElement[] {
  const out: XmlElement[] = []
  let i = 0
  const n = xml.length

  while (i < n) {
    const lt = xml.indexOf('<', i)
    if (lt < 0) break

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      i = end < 0 ? n : end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      i = end < 0 ? n : end + 3
      continue
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      i = end < 0 ? n : end + 2
      continue
    }

    const open = readTag(xml, lt)
    if (open.closing) {
      i = open.end
      continue
    }
    if (open.selfClosing) {
      out.push({ tagName: open.name, raw: xml.slice(lt, open.end) })
      i = open.end
      continue
    }

    let depth = 1
    let pos = open.end
    while (pos < n && depth > 0) {
      const next = xml.indexOf('<', pos)
      if (next < 0) {
        pos = n
        break
      }
      if (xml.startsWith('<!--', next)) {
        const end = xml.indexOf('-->', next + 4)
        pos = end < 0 ? n : end + 3
        continue
      }
      if (xml.startsWith('<![CDATA[', next)) {
        const end = xml.indexOf(']]>', next + 9)
        pos = end < 0 ? n : end + 3
        continue
      }
      const tag = readTag(xml, next)
      if (tag.name === open.name) {
        if (tag.closing) depth--
        else if (!tag.selfClosing) depth++
      }
      pos = tag.end
    }

    out.push({ tagName: open.name, raw: xml.slice(lt, pos) })
    i = pos
  }

  return out
}

/** Collect `<w:p>` elements in document order, stepping inside `<w:sdt>` content controls. */
function collectParagraphs(xml: string): string[] {
  const out: string[] = []
  for (const el of splitChildElements(xml)) {
    if (el.tagName === 'w:p') {
      out.push(el.raw)
    } else if (el.tagName === 'w:sdt') {
      const contentMatch = el.raw.match(/<w:sdtContent\b[^>]*>([\s\S]*?)<\/w:sdtContent>/)
      if (contentMatch) out.push(...collectParagraphs(contentMatch[1]))
    }
  }
  return out
}

// --- styles & paragraph classification --------------------------------------

interface StyleInfo {
  headings: Map<string, HeadingLevel>
  roles: Map<string, StyleRole>
  boldCharStyles: Set<string>
}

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

function roleFromName(name: string): StyleRole | null {
  if (/analytic/i.test(name)) return 'analytic'
  if (/undertag/i.test(name)) return 'undertag'
  if (/\bcite\b|citation/i.test(name)) return 'cite'
  return null
}

function hasBoldEnabled(rPr: string): boolean {
  const m = rPr.match(/<w:b\b([^>]*)\/?>/)
  if (!m) return false
  const val = m[1].match(/\bw:val="([^"]+)"/)?.[1]?.toLowerCase()
  return val !== '0' && val !== 'false'
}

function parseStyles(stylesXml: string | null): StyleInfo {
  const directHeadings = new Map<string, HeadingLevel>()
  const directRoles = new Map<string, StyleRole>()
  const basedOn = new Map<string, string>()
  const boldCharStyles = new Set<string>()

  if (stylesXml) {
    const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g
    let m: RegExpExecArray | null
    while ((m = styleRe.exec(stylesXml)) !== null) {
      const attrs = m[1]
      const inner = m[2]
      const idMatch = attrs.match(/\bw:styleId="([^"]+)"/)
      if (!idMatch) continue
      const styleId = decodeXmlEntities(idMatch[1])
      const nameMatch = inner.match(/<w:name\b[^>]*\bw:val="([^"]+)"/)
      const name = nameMatch ? decodeXmlEntities(nameMatch[1]) : ''
      const baseMatch = inner.match(/<w:basedOn\b[^>]*\bw:val="([^"]+)"/)
      if (baseMatch) basedOn.set(styleId, decodeXmlEntities(baseMatch[1]))

      if (/\bw:type="character"/.test(attrs)) {
        const rPr = inner.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1]
        if ((rPr && hasBoldEnabled(rPr)) || /\b(?:cite|bold|strong|13pt)\b/i.test(name) || /\b(?:cite|bold|strong)\b/i.test(styleId)) {
          boldCharStyles.add(styleId)
        }
        continue
      }

      const role = roleFromName(styleId) ?? roleFromName(name)
      if (role) {
        directRoles.set(styleId, role)
        // CardMirror analytics may carry outlineLvl 3, but they are analytics, not Heading 4 card tags.
        continue
      }

      const outlineMatch = inner.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
      const level =
        (outlineMatch ? headingLevelFromOutline(outlineMatch[1]) : null) ??
        (name ? headingLevelFromName(name) : null) ??
        headingLevelFromName(styleId)
      if (level) directHeadings.set(styleId, level)
    }
  }

  const roles = new Map<string, StyleRole>(directRoles)
  const resolveRole = (id: string, seen = new Set<string>()): StyleRole | null => {
    if (roles.has(id)) return roles.get(id)!
    if (seen.has(id)) return null
    seen.add(id)
    const parent = basedOn.get(id)
    const r = (parent ? resolveRole(parent, seen) : null) ?? roleFromName(id)
    if (r) roles.set(id, r)
    return r
  }
  for (const id of basedOn.keys()) resolveRole(id)

  const headings = new Map<string, HeadingLevel>(directHeadings)
  const resolveHeading = (id: string, seen = new Set<string>()): HeadingLevel | null => {
    if (roles.has(id)) return null
    if (headings.has(id)) return headings.get(id)!
    if (seen.has(id)) return null
    seen.add(id)
    const parent = basedOn.get(id)
    const lvl = (parent ? resolveHeading(parent, seen) : null) ?? headingLevelFromName(id)
    if (lvl) headings.set(id, lvl)
    return lvl
  }
  for (const id of basedOn.keys()) resolveHeading(id)

  return { headings, roles, boldCharStyles }
}

type ParagraphKind =
  | { type: 'heading'; level: HeadingLevel }
  | { type: 'analytic' }
  | { type: 'cite' }
  | { type: 'normal' }

function classifyParagraph(pXml: string, styles: StyleInfo): ParagraphKind {
  const pPr = pXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/)?.[1]
  if (!pPr) return { type: 'normal' }

  const styleMatch = pPr.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)
  const styleId = styleMatch ? decodeXmlEntities(styleMatch[1]) : null

  if (styleId) {
    const role = styles.roles.get(styleId) ?? roleFromName(styleId)
    if (role === 'analytic' || role === 'undertag') return { type: 'analytic' }
    if (role === 'cite') return { type: 'cite' }
  }

  const outlineMatch = pPr.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
  if (outlineMatch) {
    const lvl = headingLevelFromOutline(outlineMatch[1])
    if (lvl) return { type: 'heading', level: lvl }
  }

  if (styleId) {
    const lvl = styles.headings.get(styleId) ?? headingLevelFromName(styleId)
    if (lvl) return { type: 'heading', level: lvl }
  }

  return { type: 'normal' }
}

// --- run & text extraction ---------------------------------------------------

interface TextRun {
  text: string
  bold: boolean
  highlighted: boolean
  shaded: boolean
}

interface ParsedParagraph {
  kind: ParagraphKind
  text: string
  runs: TextRun[]
}

function extractRuns(pXml: string, styles: StyleInfo): TextRun[] {
  // Drop tracked deletions so edited cards read cleanly.
  const withoutDel = pXml.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')
  const runs: TextRun[] = []
  const runRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g
  let m: RegExpExecArray | null
  while ((m = runRe.exec(withoutDel)) !== null) {
    const inner = m[1]
    let text = ''
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g
    let t: RegExpExecArray | null
    while ((t = tokenRe.exec(inner)) !== null) {
      if (t[1] !== undefined) text += decodeXmlEntities(t[1])
      else text += ' '
    }
    if (!text) continue

    const rPr = inner.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1] ?? ''
    const rStyle = rPr.match(/<w:rStyle\b[^>]*\bw:val="([^"]+)"/)?.[1]
    const boldExplicit = hasBoldEnabled(rPr)
    const boldDisabled = /<w:b\b[^>]*\bw:val="(?:0|false)"/i.test(rPr)
    const bold = boldExplicit || (!boldDisabled && !!rStyle && styles.boldCharStyles.has(decodeXmlEntities(rStyle)))

    const hlMatch = rPr.match(/<w:highlight\b[^>]*\bw:val="([^"]+)"/)
    const highlighted = !!hlMatch && hlMatch[1].toLowerCase() !== 'none'

    const shdMatch = rPr.match(/<w:shd\b[^>]*\bw:fill="([^"]+)"/)
    const fill = shdMatch?.[1]?.toLowerCase()
    const shaded = !!fill && fill !== 'auto' && fill !== 'ffffff' && fill !== '000000' && fill !== 'none'

    runs.push({ text, bold, highlighted, shaded })
  }
  return runs
}

function parseParagraph(pXml: string, styles: StyleInfo): ParsedParagraph | null {
  const runs = extractRuns(pXml, styles)
  const text = norm(runs.map((r) => r.text).join(''))
  if (!text) return null
  return { kind: classifyParagraph(pXml, styles), text, runs }
}

// --- cite detection & shortening --------------------------------------------

const YEAR_TOKEN = /\b(?:'\d{2}|(?:1[6-9]|20)\d{2}|\d{2}|n\.?d\.?|no\s+date)\b/i
const AUTHOR_YEAR_START = /^([A-Z0-9][^\[\](—–\n]{1,65}?)(?:\s*[\[\(—–]|,\s|\s+https?:|$)/

/** Contiguous leading bold prefix of a paragraph (skipping leading whitespace runs). */
function leadingBoldText(runs: TextRun[]): { bold: string; hasNonBoldAfter: boolean } {
  let bold = ''
  let started = false
  let hasNonBoldAfter = false
  for (const r of runs) {
    if (!started && !r.text.trim()) continue
    if (r.bold) {
      if (hasNonBoldAfter) break
      started = true
      bold += r.text
    } else if (r.text.trim()) {
      if (!started) return { bold: '', hasNonBoldAfter: true }
      hasNonBoldAfter = true
    } else if (started && !hasNonBoldAfter) {
      bold += r.text
    }
  }
  return { bold: norm(bold), hasNonBoldAfter }
}

/** Heuristic for distinguishing a cite paragraph immediately after a Heading 4 Tag from a card body paragraph. */
function looksLikeCite(para: ParsedParagraph): boolean {
  const hasHighlight = para.runs.some((r) => r.highlighted)
  if (hasHighlight && para.text.length > 160) return false

  const { bold, hasNonBoldAfter } = leadingBoldText(para.runs)
  if (bold && bold.length <= 80 && (YEAR_TOKEN.test(bold) || (hasNonBoldAfter && bold.length <= 45))) {
    return true
  }

  if (para.text.length <= 500) {
    const m = para.text.match(AUTHOR_YEAR_START)
    if (m && YEAR_TOKEN.test(m[1])) {
      // If it has typical cite punctuation (brackets, parens, dash, URL, date) or is short on its own, it's a cite.
      if (para.text.length <= 120 || /[\[\(—–]|https?:|\d{1,2}\/\d{1,2}/i.test(para.text)) return true
    }
  }
  return false
}

/** Extract a concise cite label (like "Smith 24") from a Verbatim/CardMirror cite paragraph. */
export function extractShortCite(para: ParsedParagraph): string {
  const { bold, hasNonBoldAfter } = leadingBoldText(para.runs)
  if (bold && bold.length >= 2 && bold.length <= MAX_CITE_CHARS && (hasNonBoldAfter || para.text.length <= MAX_CITE_CHARS)) {
    return bold
  }
  const split = para.text.match(/^([^\[\(—–]{2,70}?)\s*(?:[\[\(—–]|https?:)/)
  if (split && YEAR_TOKEN.test(split[1])) return norm(split[1])
  if (para.text.length <= MAX_CITE_CHARS) return para.text
  return para.text.slice(0, MAX_CITE_CHARS - 1).trimEnd() + '…'
}

// --- public entry point ------------------------------------------------------

export function docTitleFromFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName
  return base.replace(/\.docx$/i, '').trim() || '1NC'
}

/**
 * Read a `.docx` speech document into a flat outline of headings, cards and analytics, in
 * document order. Which blocks make up which position is left to the planner (Claude, or
 * the heading-based fallback), since speech docs label positions in too many ways to guess
 * from structure alone. Pure: runs the same in Electron's main process and the browser.
 */
export async function parseSpeechDocx(fileName: string, bytes: Uint8Array): Promise<DocResult<ParsedSpeech>> {
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'This file is empty.' }
  }
  if (bytes.byteLength > MAX_DOCX_BYTES) {
    return { ok: false, error: 'This .docx file is too large (limit 50 MB).' }
  }

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    return { ok: false, error: "This file isn't a valid .docx document." }
  }

  const docFile = zip.file('word/document.xml')
  if (!docFile) {
    return { ok: false, error: 'This .docx file is missing word/document.xml.' }
  }

  const docXml = await docFile.async('string')
  const stylesFile = zip.file('word/styles.xml')
  const stylesXml = stylesFile ? await stylesFile.async('string') : null
  const styles = parseStyles(stylesXml)

  const bodyMatch = docXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/)
  if (!bodyMatch) {
    return { ok: false, error: 'This .docx file has no document body.' }
  }

  const blocks: SpeechBlock[] = []

  interface OpenCard {
    tag: string
    cite?: string
    bodyParagraphs: string[]
    highlightChunks: string[]
    shdChunks: string[]
    seenBody: boolean
  }

  let openCard: OpenCard | null = null

  const flushCard = () => {
    if (!openCard) return
    const { tag, cite, bodyParagraphs, highlightChunks, shdChunks } = openCard
    openCard = null

    const body = bodyParagraphs.join('\n').trim()
    const clippedBody = body.length <= MAX_CARD_CHARS ? body : body.slice(0, MAX_CARD_CHARS)
    const rawHighlight = (highlightChunks.length > 0 ? highlightChunks : shdChunks).join(' ').trim()
    const highlighted = norm(rawHighlight).slice(0, MAX_CARD_CHARS)

    if (cite || clippedBody) {
      blocks.push({
        kind: 'card',
        tag,
        ...(cite ? { cite } : {}),
        ...(clippedBody ? { card: highlighted ? { body: clippedBody, highlighted } : { body: clippedBody } } : {})
      })
    } else {
      // A tag with neither a cite nor evidence under it is an analytic (an interp, a violation...).
      blocks.push({ kind: 'analytic', text: tag })
    }
  }

  for (const pXml of collectParagraphs(bodyMatch[1])) {
    const para = parseParagraph(pXml, styles)
    if (!para) continue

    if (para.kind.type === 'heading' && para.kind.level <= 3) {
      flushCard()
      blocks.push({ kind: 'heading', level: para.kind.level as 1 | 2 | 3, text: para.text })
      continue
    }

    if (para.kind.type === 'analytic') {
      flushCard()
      blocks.push({ kind: 'analytic', text: para.text })
      continue
    }

    if (para.kind.type === 'heading' && para.kind.level === 4) {
      flushCard()
      openCard = { tag: para.text, bodyParagraphs: [], highlightChunks: [], shdChunks: [], seenBody: false }
      continue
    }

    if (para.kind.type === 'cite') {
      if (openCard && !openCard.cite && !openCard.seenBody) {
        openCard.cite = extractShortCite(para)
      } else {
        flushCard()
        blocks.push({ kind: 'analytic', text: para.text })
      }
      continue
    }

    // Normal paragraph
    if (!openCard) {
      blocks.push({ kind: 'analytic', text: para.text })
      continue
    }

    if (!openCard.cite && !openCard.seenBody && looksLikeCite(para)) {
      openCard.cite = extractShortCite(para)
      continue
    }

    openCard.seenBody = true
    openCard.bodyParagraphs.push(para.text)
    for (const run of para.runs) {
      if (run.highlighted && run.text.trim()) openCard.highlightChunks.push(run.text)
      else if (run.shaded && run.text.trim()) openCard.shdChunks.push(run.text)
    }
  }

  flushCard()

  if (!blocks.some((b) => b.kind !== 'heading')) {
    return { ok: false, error: 'No cards or analytics were found in this document.' }
  }

  return { ok: true, value: { docTitle: docTitleFromFileName(fileName), fileName, blocks } }
}
