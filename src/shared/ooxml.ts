/**
 * Low-level WordprocessingML (.docx) helpers shared by the blockfile parser (`docx.ts`) and
 * the speech backfill parser (`backfill/docx.ts`). Pure string scanning, no DOM, so it runs
 * the same in Electron's main process and the browser preview.
 */
import JSZip from 'jszip'
import { norm } from './text'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, entity: string) => {
    if (entity in ENTITIES) return ENTITIES[entity]
    const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : m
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

export interface XmlElement {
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

/** Index just past a comment, CDATA section or processing instruction at `at`, or -1 if there isn't one. */
function skipNonElement(xml: string, at: number, allowPi: boolean): number {
  const skip = (open: string, close: string) => {
    if (!xml.startsWith(open, at)) return -1
    const end = xml.indexOf(close, at + open.length)
    return end < 0 ? xml.length : end + close.length
  }
  const comment = skip('<!--', '-->')
  if (comment >= 0) return comment
  const cdata = skip('<![CDATA[', ']]>')
  if (cdata >= 0) return cdata
  return allowPi ? skip('<?', '?>') : -1
}

/**
 * Split an XML fragment (such as the inside of `<w:body>`) into its exact top-level child
 * elements, preserving every byte of raw OOXML inside each child.
 */
export function splitChildElements(xml: string): XmlElement[] {
  const out: XmlElement[] = []
  const n = xml.length
  let i = 0

  while (i < n) {
    const lt = xml.indexOf('<', i)
    if (lt < 0) break
    const skipped = skipNonElement(xml, lt, true)
    if (skipped >= 0) {
      i = skipped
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

    // Walk until the matching closing tag at depth 0.
    let depth = 1
    let pos = open.end
    while (pos < n && depth > 0) {
      const next = xml.indexOf('<', pos)
      if (next < 0) {
        pos = n
        break
      }
      const inner = skipNonElement(xml, next, false)
      if (inner >= 0) {
        pos = inner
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

// --- the package ---------------------------------------------------------------

/** Load a `.docx` archive and its main parts. Throws an Error whose message is safe to show. */
export async function openDocx(bytes: Uint8Array): Promise<{ zip: JSZip; docXml: string; stylesXml: string | null }> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new Error("This file isn't a valid .docx document.")
  }
  const docFile = zip.file('word/document.xml')
  if (!docFile) throw new Error('This .docx file is missing word/document.xml.')
  const docXml = await docFile.async('string')
  const stylesXml = (await zip.file('word/styles.xml')?.async('string')) ?? null
  return { zip, docXml, stylesXml }
}

// --- styles ------------------------------------------------------------------

export type HeadingLevel = 1 | 2 | 3 | 4

/** Verbatim's heading names (Pocket, Hat, Block, Tag) and Word's (Heading 1–4). */
export function headingLevelFromName(name: string): HeadingLevel | null {
  const s = name.trim().toLowerCase().replace(/[\s_-]+/g, '')
  if (s === 'heading1' || s === 'pocket') return 1
  if (s === 'heading2' || s === 'hat') return 2
  if (s === 'heading3' || s === 'block') return 3
  if (s === 'heading4' || s === 'tag') return 4
  return null
}

export function headingLevelFromOutline(val: string): HeadingLevel | null {
  const n = Number.parseInt(val, 10)
  if (n >= 0 && n <= 3) return (n + 1) as HeadingLevel
  return null
}

export interface StyleDef {
  styleId: string
  /** The style's display name, or '' if it has none. */
  name: string
  type: string | null
  basedOn: string | null
  /** The style's run properties (`<w:rPr>` contents), if any. */
  rPr: string | null
  /** Heading level from the style's own `<w:outlineLvl>`, if any. */
  outline: HeadingLevel | null
}

/** Every `<w:style>` in `word/styles.xml` that has an id, in document order. */
export function readStyles(stylesXml: string | null): StyleDef[] {
  if (!stylesXml) return []
  const out: StyleDef[] = []
  for (const m of stylesXml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const [, attrs, inner] = m
    const id = attrs.match(/\bw:styleId="([^"]+)"/)?.[1]
    if (!id) continue
    const name = inner.match(/<w:name\b[^>]*\bw:val="([^"]+)"/)?.[1]
    const basedOn = inner.match(/<w:basedOn\b[^>]*\bw:val="([^"]+)"/)?.[1]
    const outline = inner.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)?.[1]
    out.push({
      styleId: decodeXmlEntities(id),
      name: name ? decodeXmlEntities(name) : '',
      type: attrs.match(/\bw:type="([^"]+)"/)?.[1] ?? null,
      basedOn: basedOn ? decodeXmlEntities(basedOn) : null,
      rPr: inner.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1] ?? null,
      outline: outline ? headingLevelFromOutline(outline) : null
    })
  }
  return out
}

/** Each style's parent, for walking `w:basedOn` chains. */
export const basedOnMap = (styles: StyleDef[]) =>
  new Map(styles.flatMap((s) => (s.basedOn ? [[s.styleId, s.basedOn] as const] : [])))

/**
 * Resolve a per-style property through `w:basedOn` inheritance: a style without its own
 * value takes its parent's, else `fallback(id)`. Styles `skip` rejects never get a value.
 */
export function inheritStyles<T>(
  direct: Map<string, T>,
  basedOn: Map<string, string>,
  fallback: (id: string) => T | null = () => null,
  skip: (id: string) => boolean = () => false
): Map<string, T> {
  const resolved = new Map(direct)
  const resolve = (id: string, seen = new Set<string>()): T | null => {
    if (skip(id)) return null
    if (resolved.has(id)) return resolved.get(id)!
    if (seen.has(id)) return null
    seen.add(id)
    const parent = basedOn.get(id)
    const value = (parent ? resolve(parent, seen) : null) ?? fallback(id)
    if (value !== null) resolved.set(id, value)
    return value
  }
  for (const id of basedOn.keys()) resolve(id)
  return resolved
}

// --- paragraphs and runs -----------------------------------------------------

/** A paragraph's `<w:pPr>` contents, or null if it has none. */
export const paragraphProps = (pXml: string) => pXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/)?.[1] ?? null

export function paragraphStyleId(pXml: string): string | null {
  const m = paragraphProps(pXml)?.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)
  return m ? decodeXmlEntities(m[1]) : null
}

/** A `<w:p>`'s heading level (1–4) from its own outline level, else its style; null for body text. */
export function paragraphHeadingLevel(pXml: string, styleHeadings: Map<string, HeadingLevel>): HeadingLevel | null {
  const pPr = paragraphProps(pXml)
  if (!pPr) return null
  const outline = pPr.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/)
  const level = outline ? headingLevelFromOutline(outline[1]) : null
  if (level) return level
  const styleId = paragraphStyleId(pXml)
  return styleId ? (styleHeadings.get(styleId) ?? headingLevelFromName(styleId)) : null
}

/** Drop tracked deletions so edited text reads the way it does in Word. */
export const stripDeletions = (xml: string) => xml.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')

/** The text of `<w:t>` elements in `xml`, with tabs and breaks as spaces. */
export function runText(xml: string): string {
  let out = ''
  for (const m of xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) {
    out += m[1] !== undefined ? decodeXmlEntities(m[1]) : ' '
  }
  return out
}

/** Every `<w:r>` in a paragraph (tracked deletions dropped): its text and its `<w:rPr>` contents. */
export function readRuns(pXml: string): { text: string; rPr: string }[] {
  const runs: { text: string; rPr: string }[] = []
  for (const m of stripDeletions(pXml).matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
    const text = runText(m[1])
    if (text) runs.push({ text, rPr: m[1].match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1] ?? '' })
  }
  return runs
}

/** Visible plain text of a `<w:p>` element, skipping tracked deletions. */
export const extractParagraphText = (pXml: string) => norm(runText(stripDeletions(pXml)))

/** Whether an on/off property element (`<w:b/>`, `<w:b w:val="0"/>`) is on, or null if absent. */
export function toggle(rPr: string, tag: string): boolean | null {
  const m = rPr.match(new RegExp(`<${tag}\\b([^>]*)/?>`))
  if (!m) return null
  return !/\bw:val="(?:0|false|off)"/i.test(m[1])
}

export const runStyleId = (rPr: string) => {
  const m = rPr.match(/<w:rStyle\b[^>]*\bw:val="([^"]+)"/)
  return m ? decodeXmlEntities(m[1]) : null
}

export function runHighlighted(rPr: string): boolean {
  const m = rPr.match(/<w:highlight\b[^>]*\bw:val="([^"]+)"/)
  return !!m && m[1].toLowerCase() !== 'none'
}
