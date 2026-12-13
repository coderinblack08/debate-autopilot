/**
 * Turning an uploaded speech's outline into a plan: which lines are which position, and
 * which flow each goes on. The outline and flow list come from the renderer, so they're
 * checked before any tokens are spent, and the model's answer is checked against them
 * before it's trusted.
 */
import type { FlowSummary, OutlineEntry, PlanBackfillInput } from '../../shared/ai'
import type { BackfillPlan, PlannedPosition } from '../../shared/backfill/types'

const MAX_OUTLINE = 2_000
const MAX_FLOWS = 100
const MAX_TEXT = 300
const MAX_NOTES = 5
const MAX_NAME = 60

/** The JSON shape Claude has to answer in (structured outputs). */
export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    positions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: { type: 'integer', description: 'First outline line of the position.' },
          end: { type: 'integer', description: 'Last outline line of the position, inclusive.' },
          name: { type: 'string', description: 'Short flow name for the position.' },
          side: { type: 'string', enum: ['aff', 'neg'] },
          flowId: { type: 'string', description: 'Id of the existing flow it goes on, or "" for a new flow.' }
        },
        required: ['start', 'end', 'name', 'side', 'flowId'],
        additionalProperties: false
      }
    },
    omit: { type: 'array', items: { type: 'integer' }, description: 'Outline lines that are structure, not argument.' }
  },
  required: ['positions', 'omit'],
  additionalProperties: false
} as const

const clip = (text: string, max = MAX_TEXT) => {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`
}

/** Check a renderer-supplied request and normalize it. Throws TypeError, which IPC reports as bad_request. */
export function validatePlanInput(input: unknown): PlanBackfillInput {
  const raw = (input ?? {}) as Partial<Record<keyof PlanBackfillInput, unknown>>
  if (raw.speech !== '1NC') throw new TypeError('speech must be 1NC')
  if (!Array.isArray(raw.outline) || raw.outline.length === 0) throw new TypeError('outline is required')
  if (raw.outline.length > MAX_OUTLINE) throw new TypeError('outline is too long')
  if (!Array.isArray(raw.flows) || raw.flows.length > MAX_FLOWS) throw new TypeError('flows must be a list')

  const outline: OutlineEntry[] = raw.outline.map((e: unknown) => {
    const entry = (e ?? {}) as Record<string, unknown>
    const text = (v: unknown) => (typeof v === 'string' ? clip(v) : '')
    if (entry.kind === 'heading') {
      const level = entry.level === 1 || entry.level === 2 || entry.level === 3 ? entry.level : 3
      return { kind: 'heading', level, text: text(entry.text) }
    }
    if (entry.kind === 'card') {
      const cite = text(entry.cite)
      return { kind: 'card', tag: text(entry.tag), ...(cite ? { cite } : {}) }
    }
    return { kind: 'analytic', text: text(entry.text) }
  })

  const flows: FlowSummary[] = raw.flows.map((f: unknown) => {
    const flow = (f ?? {}) as Record<string, unknown>
    if (typeof flow.id !== 'string' || !flow.id) throw new TypeError('every flow needs an id')
    return {
      id: flow.id,
      name: typeof flow.name === 'string' ? clip(flow.name, MAX_NAME) : '',
      side: flow.side === 'aff' ? 'aff' : 'neg',
      notes: Array.isArray(flow.notes)
        ? flow.notes.filter((n): n is string => typeof n === 'string' && !!n.trim()).slice(0, MAX_NOTES).map((n) => clip(n, 160))
        : []
    }
  })

  return { speech: '1NC', outline, flows }
}

/** The user turn: the round's flows, then the numbered outline. */
export function planPrompt(input: PlanBackfillInput): string {
  const flows = input.flows.length
    ? input.flows.map((f) => {
        const notes = f.notes.length ? ` — notes: ${f.notes.map((n) => `“${n}”`).join('; ')}` : ''
        return `- id=${f.id} | ${f.side} | “${f.name}”${notes}`
      })
    : ['(none yet: every position gets a new flow)']
  const outline = input.outline.map((e, i) => {
    if (e.kind === 'heading') return `${i}. H${e.level}: ${e.text}`
    if (e.kind === 'card') return `${i}. card: ${e.tag}${e.cite ? ` — ${e.cite}` : ''}`
    return `${i}. analytic: ${e.text}`
  })
  return [
    `Speech: ${input.speech}`,
    '',
    'Flows in the round:',
    ...flows,
    '',
    `Outline (${input.outline.length} lines):`,
    ...outline,
    '',
    'Split the outline into positions and match each to a flow.'
  ].join('\n')
}

/**
 * The model's answer, made safe to apply: positions inside the outline, in order and not
 * overlapping, pointing only at flows that exist. Anything it got wrong is dropped rather
 * than guessed at.
 */
export function validatePlan(raw: unknown, input: PlanBackfillInput): BackfillPlan {
  const n = input.outline.length
  const flowIds = new Set(input.flows.map((f) => f.id))
  const obj = (raw ?? {}) as Record<string, unknown>
  const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < n

  const omit = [...new Set((Array.isArray(obj.omit) ? obj.omit : []).filter(isIndex))].sort((a, b) => a - b)

  const candidates: PlannedPosition[] = []
  for (const p of Array.isArray(obj.positions) ? obj.positions : []) {
    const pos = (p ?? {}) as Record<string, unknown>
    if (!isIndex(pos.start) || !isIndex(pos.end) || pos.end < pos.start) continue
    const flowId = typeof pos.flowId === 'string' && flowIds.has(pos.flowId) ? pos.flowId : null
    const name = typeof pos.name === 'string' ? clip(pos.name, MAX_NAME) : ''
    candidates.push({ start: pos.start, end: pos.end, name, side: pos.side === 'aff' ? 'aff' : 'neg', flowId })
  }
  candidates.sort((a, b) => a.start - b.start)

  const positions: PlannedPosition[] = []
  let next = 0
  for (const p of candidates) {
    if (p.start < next) continue // overlaps the one before
    positions.push(p)
    next = p.end + 1
  }

  if (positions.length === 0) throw new RangeError('The model found no positions in this document.')
  return { positions, omit }
}
