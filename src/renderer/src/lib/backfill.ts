/**
 * Pure flow-matching and backfill logic: maps sections from an uploaded speech `.docx`
 * onto existing flows or new flows, detects existing cells that will be overwritten, and
 * writes cards, headings, and analytics into the target speech column.
 */
import type { BackfillSpeech, SpeechItem, SpeechSection } from '../../../shared/backfill/types'
import { speechColumn, speechesFor, type CellSource, type Flow, type Row, type Side, type Speech } from './flows'
import { applyChanges, type CellChange } from './grid'

export const BACKFILL_TOKEN_PREFIX = 'backfill:'

export const isBackfillToken = (token: string | undefined): boolean =>
  typeof token === 'string' && token.startsWith(BACKFILL_TOKEN_PREFIX)

export const isBackfillSource = (source: CellSource | undefined): boolean => isBackfillToken(source?.token)

export const BACKFILL_READ_ONLY_MESSAGE =
  'Cards from an uploaded speech are read-only. Delete removes it, ⌘E extends it.'

export type SectionTarget =
  | { kind: 'existing'; flowId: string }
  | { kind: 'create'; name: string; side: Side }
  | { kind: 'skip' }

export interface SectionAssignment {
  section: SpeechSection
  target: SectionTarget
}

export interface SectionCounts {
  cards: number
  analytics: number
  headings: number
}

export interface OverwriteInfo {
  flow: Flow
  count: number
}

export interface BackfillResult {
  flows: Flow[]
  /** Existing flows whose rows changed, so App can push each one's prior rows onto undo history. */
  updatedIds: string[]
  createdIds: string[]
  /** First affected flow to bring into view after applying. */
  focusFlowId: string | null
  stats: {
    updatedFlows: number
    createdFlows: number
    cards: number
    analytics: number
  }
}

/** Count cards, analytics, and sub-headings in a section. */
export function sectionCounts(section: SpeechSection): SectionCounts {
  let cards = 0
  let analytics = 0
  let headings = 0
  for (const item of section.items) {
    if (item.kind === 'card') cards++
    else if (item.kind === 'analytic') analytics++
    else headings++
  }
  return { cards, analytics, headings }
}

/** Clean a heading from a speech doc into a concise flow tab name (e.g. "1NC - Politics DA" -> "Politics DA"). */
export function cleanSectionName(title: string): string {
  const cleaned = title
    .replace(/^(?:1nc|2ac|2nc|1nr|1ar|2nr|2ar)\s*[-:–—]\s*/i, '')
    .replace(/^(?:a\/t|at)\s*[:\-–—]?\s+/i, '')
    .replace(/^off\s*\d+\s*[-:–—]\s*/i, '')
    .trim()
  return cleaned || title.trim() || 'Off'
}

/** Number of non-empty cells already in `flow`'s column for `speech`. */
export function existingSpeechCellCount(flow: Flow, speech: Speech): number {
  let count = 0
  for (const row of flow.rows) {
    if (row[speech]?.trim()) count++
  }
  return count
}

// --- auto-matching -----------------------------------------------------------

const ALIASES: Record<string, string[]> = {
  t: ['topicality'],
  topicality: ['t'],
  da: ['disad', 'disadvantage'],
  disad: ['da', 'disadvantage'],
  disadvantage: ['da', 'disad'],
  cp: ['counterplan'],
  counterplan: ['cp'],
  k: ['kritik', 'critique'],
  kritik: ['k', 'critique'],
  critique: ['k', 'kritik'],
  ptx: ['politics', 'political'],
  politics: ['ptx', 'political'],
  adv: ['advantage'],
  advantage: ['adv'],
  solv: ['solvency'],
  solvency: ['solv'],
  econ: ['economy', 'economic'],
  economy: ['econ', 'economic'],
  economic: ['econ', 'economy'],
  heg: ['hegemony'],
  hegemony: ['heg'],
  cap: ['capitalism', 'capitalist'],
  capitalism: ['cap'],
  fw: ['framework'],
  framework: ['fw'],
  env: ['environment', 'warming', 'climate'],
  climate: ['warming'],
  warming: ['climate']
}

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'be', 'by', 'with', 'vs', 'v', '1nc', '1ac', 'at', 'case', 'off'])

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function tokenize(text: string, keepSingleLetters = true): string[] {
  const raw = normalizeText(text).split(/\s+/).filter(Boolean)
  return raw.filter((tok) => {
    if (STOP_WORDS.has(tok)) return false
    if (tok.length === 1 && !keepSingleLetters) return false
    if (tok.length === 1 && tok !== 't' && tok !== 'k' && !/^\d$/.test(tok)) return false
    return true
  })
}

function expandTokens(tokens: string[]): Set<string> {
  const out = new Set<string>()
  for (const tok of tokens) {
    out.add(tok)
    for (const alias of ALIASES[tok] ?? []) out.add(alias)
  }
  return out
}

/** Collect meaningful tokens from an aff flow's 1AC column so generic names like "Adv 1" still match "Warming". */
function flow1acTokens(flow: Flow): Set<string> {
  if (flow.side !== 'aff') return new Set()
  const out = new Set<string>()
  for (const row of flow.rows) {
    const text = row['1AC']
    if (!text) continue
    for (const tok of tokenize(text, false)) {
      if (tok.length >= 3) out.add(tok)
    }
  }
  return expandTokens([...out])
}

function scoreMatch(section: SpeechSection, flow: Flow, contentTokens: Set<string>): number {
  const secClean = normalizeText(cleanSectionName(section.title))
  const flowClean = normalizeText(cleanSectionName(flow.name))
  if (!secClean || !flowClean) return 0

  let score = 0
  if (secClean === flowClean) {
    score = 100
  } else {
    const secTokens = tokenize(cleanSectionName(section.title))
    const flowTokens = tokenize(cleanSectionName(flow.name))
    const secExpanded = expandTokens(secTokens)
    const flowExpanded = expandTokens(flowTokens)

    // Whole-word prefix/containment (e.g. "Adv 1 - Warming" matches "Adv 1", "T - USFG" matches "T").
    const paddedSec = ` ${secClean} `
    const paddedFlow = ` ${flowClean} `
    if (
      (flowClean.length >= 2 || flowClean === 't' || flowClean === 'k') &&
      (paddedSec.includes(paddedFlow) || paddedFlow.includes(paddedSec))
    ) {
      score = Math.max(score, 80)
    }

    // Token overlap across normalized & alias-expanded tokens.
    if (secTokens.length > 0 && flowTokens.length > 0) {
      const secHits = secTokens.filter((t) => flowExpanded.has(t)).length
      const flowHits = flowTokens.filter((t) => secExpanded.has(t)).length
      const coverage = Math.max(secHits / secTokens.length, flowHits / flowTokens.length)
      const jaccard = secHits / new Set([...secTokens, ...flowTokens]).size
      if (secHits > 0 || flowHits > 0) {
        score = Math.max(score, Math.round(coverage * 55 + jaccard * 25))
      }
    }

    // Content match against an aff flow's 1AC text (e.g. section "Warming" -> flow "Adv 1" with warming cards).
    if (flow.side === 'aff' && contentTokens.size > 0 && secTokens.length > 0) {
      const titleHits = secTokens.filter((t) => t.length >= 3 && contentTokens.has(t)).length
      if (titleHits > 0) {
        const ratio = titleHits / secTokens.filter((t) => t.length >= 3).length
        score = Math.max(score, Math.round(45 + ratio * 25))
      }
    }
  }

  if (score === 0) return 0
  // Gentle side tie-breaker: prefer matching Case sections to aff flows and off-case to neg flows.
  if (flow.side === section.hintSide) score += 8
  return score
}

const MATCH_THRESHOLD = 45

/**
 * Automatically map each parsed section to an existing flow (1-to-1 best match above threshold)
 * or propose creating a new flow for unmatched sections.
 */
export function autoAssignSections(
  sections: SpeechSection[],
  flows: Flow[],
  _speech: BackfillSpeech
): SectionAssignment[] {
  const contentByFlow = new Map(flows.map((f) => [f.id, flow1acTokens(f)]))

  const candidates: { sectionIndex: number; flowId: string; score: number }[] = []
  sections.forEach((section, sectionIndex) => {
    for (const flow of flows) {
      const score = scoreMatch(section, flow, contentByFlow.get(flow.id) ?? new Set())
      if (score >= MATCH_THRESHOLD) candidates.push({ sectionIndex, flowId: flow.id, score })
    }
  })

  candidates.sort((a, b) => b.score - a.score || a.sectionIndex - b.sectionIndex)

  const matchedSection = new Map<number, string>()
  const claimedFlow = new Set<string>()
  for (const c of candidates) {
    if (matchedSection.has(c.sectionIndex) || claimedFlow.has(c.flowId)) continue
    matchedSection.set(c.sectionIndex, c.flowId)
    claimedFlow.add(c.flowId)
  }

  return sections.map((section, idx) => {
    const flowId = matchedSection.get(idx)
    if (flowId) return { section, target: { kind: 'existing', flowId } }
    return {
      section,
      target: {
        kind: 'create',
        name: cleanSectionName(section.title),
        side: section.hintSide
      }
    }
  })
}

/** Existing flows targeted by `assignments` that already have non-empty cells in `speech`. */
export function overwrittenFlows(
  assignments: SectionAssignment[],
  flows: Flow[],
  speech: Speech
): OverwriteInfo[] {
  const targeted = new Set<string>()
  for (const a of assignments) {
    if (a.target.kind === 'existing') targeted.add(a.target.flowId)
  }
  const out: OverwriteInfo[] = []
  for (const flow of flows) {
    if (!targeted.has(flow.id)) continue
    const count = existingSpeechCellCount(flow, speech)
    if (count > 0) out.push({ flow, count })
  }
  return out
}

// --- writing cells into the speech column ------------------------------------

interface CellEntry {
  value: string
  src: CellSource | null
}

function itemToCell(item: SpeechItem, docTitle: string, nextToken: () => string): CellEntry {
  if (item.kind === 'heading') {
    return {
      value: item.text,
      src: {
        token: nextToken(),
        ...(docTitle ? { title: docTitle } : {}),
        heading: true
      }
    }
  }
  if (item.kind === 'card') {
    const tagLines = item.tag.split('\n')
    const citeLines = item.cite ? item.cite.split('\n') : []
    const value = item.cite ? `${item.tag}\n${item.cite}` : item.tag
    const cites = citeLines.map((_, i) => tagLines.length + i)
    return {
      value,
      src: {
        token: nextToken(),
        ...(docTitle ? { title: docTitle } : {}),
        ...(cites.length ? { cites } : {}),
        ...(item.card ? { card: item.card } : {})
      }
    }
  }
  // Analytics land as plain editable cells so debaters can annotate them during the round.
  return { value: item.text, src: null }
}

/**
 * Build cell changes that replace the entire `speech` column of a flow with the given section(s),
 * leaving every other speech column untouched.
 */
export function buildBackfillChanges(
  sections: SpeechSection[],
  docTitle: string,
  existingRows: Row[],
  side: Side,
  speech: Speech,
  makeToken: () => string = () => `${BACKFILL_TOKEN_PREFIX}${crypto.randomUUID()}`
): CellChange[] {
  const col = speechColumn(side, speech)
  const cells: CellEntry[] = []
  const multi = sections.length > 1

  sections.forEach((section, idx) => {
    if (multi && idx > 0) cells.push({ value: '', src: null })
    if (multi) {
      cells.push({
        value: cleanSectionName(section.title),
        src: {
          token: makeToken(),
          ...(docTitle ? { title: docTitle } : {}),
          heading: true
        }
      })
    }
    for (const item of section.items) {
      cells.push(itemToCell(item, docTitle, makeToken))
    }
  })

  const changes: CellChange[] = cells.map((cell, r) => ({
    r,
    c: col,
    value: cell.value,
    src: cell.src,
    ext: false
  }))

  // Clear any leftover cells below the new speech in this column only.
  for (let r = cells.length; r < existingRows.length; r++) {
    if (existingRows[r]?.[speech] || existingRows[r]?.src?.[speech] || existingRows[r]?.ext?.[speech]) {
      changes.push({ r, c: col, value: '', src: null, ext: false })
    }
  }

  return changes
}

/** Apply the user's confirmed backfill assignments to the round's flows. */
export function applyBackfill(
  flows: Flow[],
  assignments: SectionAssignment[],
  docTitle: string,
  speech: BackfillSpeech,
  makeId: () => string = () => crypto.randomUUID()
): BackfillResult {
  const byExistingId = new Map<string, SpeechSection[]>()
  const toCreate: { name: string; side: Side; section: SpeechSection }[] = []

  let cards = 0
  let analytics = 0

  for (const { section, target } of assignments) {
    if (target.kind === 'skip') continue
    const counts = sectionCounts(section)
    cards += counts.cards
    analytics += counts.analytics

    if (target.kind === 'existing') {
      byExistingId.set(target.flowId, [...(byExistingId.get(target.flowId) ?? []), section])
    } else {
      toCreate.push({ name: target.name.trim() || cleanSectionName(section.title), side: target.side, section })
    }
  }

  const makeToken = () => `${BACKFILL_TOKEN_PREFIX}${makeId()}`
  const updatedIds: string[] = []
  let focusFlowId: string | null = null

  const updatedFlows = flows.map((flow) => {
    const sections = byExistingId.get(flow.id)
    if (!sections) return flow
    const speeches = speechesFor(flow.side)
    const changes = buildBackfillChanges(sections, docTitle, flow.rows, flow.side, speech, makeToken)
    const nextRows = applyChanges(flow.rows, speeches, changes)
    if (nextRows !== flow.rows) updatedIds.push(flow.id)
    focusFlowId ??= flow.id
    return nextRows === flow.rows ? flow : { ...flow, rows: nextRows }
  })

  const createdFlows: Flow[] = toCreate.map(({ name, side, section }) => {
    const speeches = speechesFor(side)
    const changes = buildBackfillChanges([section], docTitle, [], side, speech, makeToken)
    const id = makeId()
    focusFlowId ??= id
    return {
      id,
      name,
      side,
      rows: applyChanges([], speeches, changes)
    }
  })

  return {
    flows: [...updatedFlows, ...createdFlows],
    updatedIds,
    createdIds: createdFlows.map((f) => f.id),
    focusFlowId,
    stats: {
      updatedFlows: byExistingId.size,
      createdFlows: createdFlows.length,
      cards,
      analytics
    }
  }
}

const MAX_NAMED = 4

/** "A, B and C", or "A, B, C, D and 3 more" past MAX_NAMED. */
function listNames(names: string[]): string {
  const shown = names.length > MAX_NAMED ? [...names.slice(0, MAX_NAMED), `${names.length - MAX_NAMED} more`] : names
  return shown.length <= 1 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

/**
 * The toast after a backfill. It names every flow it wrote to, since that's the review:
 * a section that landed on the wrong flow shows up here, and ⌘Z or a cut puts it right.
 */
export function backfillSummary(speech: BackfillSpeech, result: Pick<BackfillResult, 'flows' | 'updatedIds' | 'createdIds'>): string {
  const name = (id: string) => result.flows.find((f) => f.id === id)?.name ?? ''
  const updated = result.updatedIds.map(name).filter(Boolean)
  const created = result.createdIds.map(name).filter(Boolean)
  if (!updated.length && !created.length) return `Nothing in that file went into the ${speech}.`
  const parts: string[] = []
  if (updated.length) parts.push(listNames(updated))
  if (created.length) parts.push(`${created.length === 1 ? 'a new flow' : 'new flows'} ${listNames(created)}`)
  return `Backfilled the ${speech} into ${parts.join(', plus ')}.`
}
