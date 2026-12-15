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
import type { DocResult } from '../document'
import {
  basedOnMap,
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
} from '../ooxml'
import { norm } from '../text'
import type { ParsedSpeech, SpeechBlock } from './types'

/** Matches cardmirror.ts and the main process's limit on what Claude will extend. */
const MAX_CARD_CHARS = 50_000
const MAX_CITE_CHARS = 90
const MAX_DOCX_BYTES = 50 * 1024 * 1024

type StyleRole = 'analytic' | 'undertag' | 'cite'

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

function roleFromName(name: string): StyleRole | null {
  if (/analytic/i.test(name)) return 'analytic'
  if (/undertag/i.test(name)) return 'undertag'
  if (/\bcite\b|citation/i.test(name)) return 'cite'
  return null
}

function parseStyles(stylesXml: string | null): StyleInfo {
  const styles = readStyles(stylesXml)
  const directHeadings = new Map<string, HeadingLevel>()
  const directRoles = new Map<string, StyleRole>()
  const boldCharStyles = new Set<string>()

  for (const style of styles) {
    const { styleId, name } = style
    if (style.type === 'character') {
      if ((style.rPr && toggle(style.rPr, 'w:b')) || /\b(?:cite|bold|strong|13pt)\b/i.test(name) || /\b(?:cite|bold|strong)\b/i.test(styleId)) {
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
    const level = style.outline ?? (name ? headingLevelFromName(name) : null) ?? headingLevelFromName(styleId)
    if (level) directHeadings.set(styleId, level)
  }

  const basedOn = basedOnMap(styles)
  const roles = inheritStyles(directRoles, basedOn, roleFromName)
  const headings = inheritStyles(directHeadings, basedOn, headingLevelFromName, (id) => roles.has(id))
  return { headings, roles, boldCharStyles }
}

type ParagraphKind =
  | { type: 'heading'; level: HeadingLevel }
  | { type: 'analytic' }
  | { type: 'cite' }
  | { type: 'normal' }

function classifyParagraph(pXml: string, styles: StyleInfo): ParagraphKind {
  const styleId = paragraphStyleId(pXml)
  const role = styleId ? (styles.roles.get(styleId) ?? roleFromName(styleId)) : null
  if (role === 'analytic' || role === 'undertag') return { type: 'analytic' }
  if (role === 'cite') return { type: 'cite' }
  const level = paragraphHeadingLevel(pXml, styles.headings)
  return level ? { type: 'heading', level } : { type: 'normal' }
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
  return readRuns(pXml).map(({ text, rPr }) => {
    const rStyle = runStyleId(rPr)
    const bold = toggle(rPr, 'w:b') ?? (!!rStyle && styles.boldCharStyles.has(rStyle))
    const fill = rPr.match(/<w:shd\b[^>]*\bw:fill="([^"]+)"/)?.[1]?.toLowerCase()
    const shaded = !!fill && fill !== 'auto' && fill !== 'ffffff' && fill !== '000000' && fill !== 'none'
    return { text, bold, highlighted: runHighlighted(rPr), shaded }
  })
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
function extractShortCite(para: ParsedParagraph): string {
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

function docTitleFromFileName(fileName: string): string {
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

  let docXml: string
  let stylesXml: string | null
  try {
    ;({ docXml, stylesXml } = await openDocx(bytes))
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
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
