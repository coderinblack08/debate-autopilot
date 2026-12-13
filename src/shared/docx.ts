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
import type { BlockInfo, ExportItem, ExportSpeechRequest } from './blockfile'

export interface ParsedBlock extends BlockInfo {
  /** Exact raw XML of the Heading 3 paragraph and every body element under it until the next Heading 1–3. */
  elements: string[]
}

export interface ParsedCard {
  tag: string
  /** Exact raw XML of the Heading 4 paragraph and every body element under it until the next Heading 1–4. */
  elements: string[]
}

export interface ParsedDocx {
  blocks: ParsedBlock[]
  cards: ParsedCard[]
  /** The base document.xml wrapper before `<w:body>` and after `</w:body>`. */
  beforeBody: string
  bodyOpenTag: string
  afterBody: string
  /** Trailing `<w:sectPr>...</w:sectPr>` from `<w:body>`, if present. */
  sectPr: string
}

const MAX_TAGS_PER_BLOCK = 6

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
      const baseMatch = inner.match(/<w:basedOn\b[^>]*\bw:val="([^"]+)"/)
      if (baseMatch) basedOn.set(styleId, decodeXmlEntities(baseMatch[1]))

      // CardMirror analytics may carry outlineLvl 3, but they are analytics, not Heading 4 card tags.
      if (/analytic/i.test(styleId) || /analytic/i.test(name)) continue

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

// --- parsing a .docx archive -------------------------------------------------

/** Parse a `.docx` file's bytes, extracting all Level 3 blocks (and Level 4 cards) with their exact raw OOXML. */
export async function parseDocx(bytes: Uint8Array): Promise<ParsedDocx> {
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
      blocks.push({
        index: blocks.length,
        heading: el.text,
        ...(currentPocket ? { pocket: currentPocket } : {}),
        ...(currentHat ? { hat: currentHat } : {}),
        ...(tags.length ? { tags } : {}),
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

  return { blocks, cards, beforeBody, bodyOpenTag, afterBody, sectPr }
}

/** Public summary of blocks in a `.docx` file (safe to send over IPC). */
export async function parseDocxBlockSummary(bytes: Uint8Array): Promise<BlockInfo[]> {
  const parsed = await parseDocx(bytes)
  return parsed.blocks.map(({ index, heading, pocket, hat, tags }) => ({
    index,
    heading,
    ...(pocket ? { pocket } : {}),
    ...(hat ? { hat } : {}),
    ...(tags ? { tags } : {})
  }))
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
    bodyElements.push(
      headingParagraph(req.sections.length > 1 ? 1 : 2, `${section.flowName} — ${req.speech}`)
    )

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
