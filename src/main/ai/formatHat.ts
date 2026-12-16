/**
 * Pure helpers for formatting policy debate flow names into Verbatim / CardMirror Hat
 * (Heading 2) titles (e.g. "t minerals" -> "T---Minerals", "primacy k" -> "K---Primacy").
 */
import type { FormatHatsInput, HatFlow } from '../../shared/ai'
import type { ExportSection } from '../../shared/blockfile'
import { isObject } from '../../shared/text'
import { oneLine, parseJsonObject } from './reply'

const MAX_FLOWS = 100
const MAX_NAME_CHARS = 200
const MAX_SAMPLE_CHARS = 400

/** What Claude needs to know about an exported flow: its name and a taste of its arguments. */
export function hatFlow(section: ExportSection): HatFlow {
  const sample = section.items
    .slice(0, 3)
    .map((item) => (item.kind === 'block' ? item.heading : item.text))
    .map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 120))
    .filter(Boolean)
    .join(' | ')
  return { name: section.flowName, ...(section.side ? { side: section.side } : {}), sample }
}

/** Check a request and normalize it. Throws TypeError, which is reported as bad_request. */
export function validateFormatHats(input: unknown): FormatHatsInput {
  if (!isObject(input) || !Array.isArray(input.flows) || input.flows.length === 0) {
    throw new TypeError('flows must be a non-empty array')
  }
  if (input.flows.length > MAX_FLOWS) throw new TypeError('too many flows')
  if (typeof input.speech !== 'string' || !/^[12][AN][CR]$/.test(input.speech)) throw new TypeError('unknown speech')
  return {
    speech: input.speech as FormatHatsInput['speech'],
    flows: input.flows.map((flow: unknown) => {
      if (!isObject(flow) || typeof flow.name !== 'string') throw new TypeError('every flow needs a name')
      return {
        name: flow.name.slice(0, MAX_NAME_CHARS),
        ...(flow.side === 'aff' || flow.side === 'neg' ? { side: flow.side } : {}),
        sample: typeof flow.sample === 'string' ? flow.sample.slice(0, MAX_SAMPLE_CHARS) : ''
      }
    })
  }
}

/** Build the user prompt for formatting one or more exported flows into Hat headings. */
export function formatHatsPrompt({ speech, flows }: FormatHatsInput): string {
  const lines = [`Speech: ${speech}`, '', 'Flows to format as Hats:']
  flows.forEach((f, i) => {
    const side = f.side ? ` [${f.side}]` : ''
    const context = f.sample ? ` — sample args: ${f.sample}` : ''
    lines.push(`${i + 1}. "${f.name}"${side}${context}`)
  })
  lines.push('', 'Return JSON: {"hats":[...]}')
  return lines.join('\n')
}

/** Normalize one Hat string returned by the model. */
export function cleanHat(text: string): string {
  return oneLine(text)
    .replace(/\s*(?:—|–|-{2,})\s*/, '---')
    .trim()
}

/** Parse Haiku's JSON response into an array of Hats matching `expectedCount`, or null if invalid. */
export function parseHatsResponse(text: string, expectedCount: number): string[] | null {
  const raw = parseJsonObject(text)?.hats
  if (!Array.isArray(raw) || raw.length !== expectedCount) return null
  const cleaned = raw.map((h) => (typeof h === 'string' ? cleanHat(h) : ''))
  return cleaned.every(Boolean) ? cleaned : null
}
