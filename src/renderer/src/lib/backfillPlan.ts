/**
 * From an uploaded speech's outline to section assignments: what Claude is shown, how its
 * plan becomes flow writes, and the heading-based fallback used when Claude can't be
 * reached (no API key, offline, the browser preview).
 */
import type { FlowSummary, OutlineEntry } from '../../../shared/ai'
import type { BackfillPlan, BackfillSpeech, SpeechBlock, SpeechItem, SpeechSection } from '../../../shared/backfill/types'
import { autoAssignSections, type SectionAssignment } from './backfill'
import { speechesFor, type Flow, type Side } from './flows'

const OUTLINE_TEXT = 200
const OUTLINE_CITE = 80
const FLOW_NOTES = 3
const NAME_LINE_MAX = 40

const clip = (text: string, max: number) => {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`
}

/** Speech names that mark a heading as structure ("1NC", "Warming---1NC"), not a name. */
const SPEECH_LABEL = /^(?:1ac|1nc|2ac|2nc|1nr|1ar|2nr|2ar)$/i
/** Headings that only group positions. */
const PLACEHOLDER = /^(?:1nc|off|off[\s-]?case|offcase|neg|negative|on[\s-]?case|case|speech)$/i
/** A grouping heading whose positions are case arguments. */
const CASE_GROUP = /\b(?:adv(?:antage)?s?|case|on[\s-]?case|solvency|harms?|contention|aff)\b/i

/**
 * A Verbatim heading as it reads on a flow: "AT: Impact---Taiwan---1NC" becomes
 * "AT: Impact – Taiwan". Empty when the heading was only a speech label.
 */
export function cleanHeading(text: string): string {
  return text
    .split(/\s*(?:-{2,}|—|–)\s*/)
    .map((part) => part.trim())
    .filter((part) => part && !SPEECH_LABEL.test(part))
    .join(' – ')
}

const isPlaceholder = (text: string) => !cleanHeading(text) || PLACEHOLDER.test(cleanHeading(text))

/** What Claude reads: headings, tags, cites and analytics, never card bodies. */
export function outlineFor(blocks: SpeechBlock[]): OutlineEntry[] {
  return blocks.map((b) => {
    if (b.kind === 'heading') return { kind: 'heading', level: b.level, text: clip(b.text, OUTLINE_TEXT) }
    if (b.kind === 'card') return { kind: 'card', tag: clip(b.tag, OUTLINE_TEXT), ...(b.cite ? { cite: clip(b.cite, OUTLINE_CITE) } : {}) }
    return { kind: 'analytic', text: clip(b.text, OUTLINE_TEXT) }
  })
}

/** The round's flows, with the first cells of their first column so "Adv 1" and "Adv 2" can be told apart. */
export function flowSummaries(flows: Flow[]): FlowSummary[] {
  return flows.map((f) => {
    const first = speechesFor(f.side)[0]
    const notes = f.rows.flatMap((r) => (r[first]?.trim() ? [clip(r[first]!, 160)] : [])).slice(0, FLOW_NOTES)
    return { id: f.id, name: f.name, side: f.side, notes }
  })
}

/** A block as a flow cell, or null for a heading that's only structure. */
function toItem(block: SpeechBlock): SpeechItem | null {
  if (block.kind !== 'heading') return block
  const text = cleanHeading(block.text)
  return text && !PLACEHOLDER.test(text) ? { kind: 'heading', text } : null
}

/**
 * Whether the block at `k` only names the position: a short line ("Capitalism K", "T-ASPEC")
 * right under a placeholder heading like "1NC". It's already the flow's name, so it isn't
 * written as a cell, whether or not the planner thought to leave it out.
 */
function isNamingLine(blocks: SpeechBlock[], k: number): boolean {
  const block = blocks[k]
  const before = blocks[k - 1]
  return (
    block?.kind === 'analytic' &&
    block.text.length <= NAME_LINE_MAX &&
    !/[.?!]$/.test(block.text) &&
    before?.kind === 'heading' &&
    isPlaceholder(before.text)
  )
}

/** Claude's plan as assignments. A flow it named that has since been deleted gets recreated. */
export function assignmentsFromPlan(blocks: SpeechBlock[], plan: BackfillPlan, flows: Flow[]): SectionAssignment[] {
  const omit = new Set(plan.omit)
  const existing = new Set(flows.map((f) => f.id))
  const out: SectionAssignment[] = []
  plan.positions.forEach((p, i) => {
    const name = p.name.trim() || 'Off'
    const items: SpeechItem[] = []
    for (let k = p.start; k <= p.end && k < blocks.length; k++) {
      if (omit.has(k) || isNamingLine(blocks, k)) continue
      const block = blocks[k]
      // The heading a position opens with ("Adv---Resiliency", "Politics DA") is its flow's name, not a cell.
      if (!items.length && block.kind === 'heading' && (block.level < 3 || cleanHeading(block.text).toLowerCase() === name.toLowerCase())) continue
      const item = toItem(block)
      if (item) items.push(item)
    }
    if (!items.length) return
    const section: SpeechSection = { id: `pos-${i}`, title: name, hintSide: p.side, items }
    out.push({
      section,
      target: p.flowId && existing.has(p.flowId) ? { kind: 'existing', flowId: p.flowId } : { kind: 'create', name, side: p.side }
    })
  })
  return out
}

// --- fallback ------------------------------------------------------------------

/** A short name from a position's first tag, when nothing in the document names it. */
function nameFromTag(items: SpeechItem[]): string {
  const first = items.find((i) => i.kind === 'card' || i.kind === 'analytic')
  if (!first) return 'Off'
  const text = first.kind === 'card' ? first.tag : first.text
  const words = text.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 4)
  return words.join(' ') || 'Off'
}

/**
 * Split by headings alone, for when Claude isn't available. Positions are the deepest
 * heading level the document uses (blocks, usually); a placeholder heading like "1NC"
 * takes its name from the short line under it. Blocks under a case heading ("Adv---
 * Resiliency", "Case") go together onto one aff flow. Then each position is matched to a
 * flow by name.
 */
export function fallbackAssignments(blocks: SpeechBlock[], flows: Flow[], speech: BackfillSpeech): SectionAssignment[] {
  const levels = new Set(blocks.flatMap((b) => (b.kind === 'heading' ? [b.level] : [])))
  const posLevel = levels.has(3) ? 3 : levels.has(2) ? 2 : levels.has(1) ? 1 : 0

  interface Group {
    heading: string
    context: string
    blocks: SpeechBlock[]
  }
  const groups: Group[] = []
  const leading: SpeechBlock[] = []
  let context = ''
  for (const b of blocks) {
    if (b.kind === 'heading' && b.level < posLevel) {
      context = b.text
      groups.push({ heading: '', context, blocks: [] }) // closes the open position
      continue
    }
    if (b.kind === 'heading' && b.level === posLevel) {
      groups.push({ heading: b.text, context, blocks: [] })
      continue
    }
    const open = groups[groups.length - 1]
    if (open) open.blocks.push(b)
    else leading.push(b)
  }

  const sections: SpeechSection[] = []
  const push = (title: string, side: Side, items: SpeechItem[]) => {
    if (items.length) sections.push({ id: `pos-${sections.length}`, title, hintSide: side, items })
  }

  // Content before any position heading only counts if it has evidence in it (a flat doc).
  if (leading.some((b) => b.kind === 'card')) {
    const items = leading.flatMap((b) => toItem(b) ?? [])
    push(nameFromTag(items), 'neg', items)
  }

  let caseGroup = null as { context: string; items: SpeechItem[] } | null
  const flushCase = () => {
    if (caseGroup) push(cleanHeading(caseGroup.context) || 'Case', 'aff', caseGroup.items)
    caseGroup = null
  }

  for (const g of groups) {
    const isCase = !!g.context && !PLACEHOLDER.test(cleanHeading(g.context)) && CASE_GROUP.test(g.context)
    if (isCase) {
      if (caseGroup?.context !== g.context) {
        flushCase()
        caseGroup = { context: g.context, items: [] }
      }
      const heading = g.heading ? toItem({ kind: 'heading', level: 3, text: g.heading }) : null
      caseGroup!.items.push(...(heading ? [heading] : []), ...g.blocks.flatMap((b) => toItem(b) ?? []))
      continue
    }
    flushCase()
    let rest = g.blocks
    let name = g.heading && !isPlaceholder(g.heading) ? cleanHeading(g.heading) : ''
    if (!name) {
      const first = rest[0]
      if (first?.kind === 'analytic' && first.text.length <= NAME_LINE_MAX) {
        name = first.text
        rest = rest.slice(1)
      }
    }
    const items = rest.flatMap((b) => toItem(b) ?? [])
    push(name || nameFromTag(items), 'neg', items)
  }
  flushCase()

  return autoAssignSections(sections, flows, speech)
}
