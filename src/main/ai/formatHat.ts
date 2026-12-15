/**
 * Pure helpers for formatting policy debate flow names into Verbatim / CardMirror Hat
 * (Heading 2) titles (e.g. "t minerals" -> "T---Minerals", "primacy k" -> "K---Primacy").
 */
import type { ExportSection } from '../../shared/blockfile'
import type { Speech } from '../../renderer/src/lib/flows'
import { oneLine, parseJsonObject } from './reply'

function sectionSample(section: ExportSection): string {
  return section.items
    .slice(0, 3)
    .map((item) => (item.kind === 'block' ? item.heading : item.text))
    .map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 120))
    .filter(Boolean)
    .join(' | ')
}

/** Build the user prompt for formatting one or more exported flows into Hat headings. */
export function formatHatsPrompt(sections: ExportSection[], speech: Speech): string {
  const lines = [`Speech: ${speech}`, '', 'Flows to format as Hats:']
  sections.forEach((s, i) => {
    const side = s.side ? ` [${s.side}]` : ''
    const sample = sectionSample(s)
    const context = sample ? ` — sample args: ${sample}` : ''
    lines.push(`${i + 1}. "${s.flowName}"${side}${context}`)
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
