import type { ExtendCardInput } from '../../shared/ai'

/** Longest card body we'll send. A card is a few thousand characters; this only stops abuse. */
export const MAX_BODY_CHARS = 60_000
const MAX_FIELD_CHARS = 2_000

/** A skill file is Markdown with YAML frontmatter; the model only needs the Markdown. */
export function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
}

/** Check a renderer-supplied card and normalize it. Throws TypeError, which IPC reports as bad_request. */
export function validateCard(input: unknown): ExtendCardInput {
  const card = (input ?? {}) as Partial<Record<keyof ExtendCardInput, unknown>>
  const field = (value: unknown, name: string, max: number, required: boolean) => {
    if (value === undefined && !required) return undefined
    if (typeof value !== 'string') throw new TypeError(`${name} must be a string`)
    const text = value.trim()
    if (required && !text) throw new TypeError(`${name} is required`)
    if (text.length > max) throw new TypeError(`${name} is too long`)
    return text
  }
  const highlighted = field(card.highlighted, 'highlighted', MAX_BODY_CHARS, false)
  return {
    tag: field(card.tag, 'tag', MAX_FIELD_CHARS, true)!,
    cite: field(card.cite, 'cite', MAX_FIELD_CHARS, false) ?? '',
    body: field(card.body, 'body', MAX_BODY_CHARS, true)!,
    ...(highlighted ? { highlighted } : {})
  }
}

/** The user turn: the card laid out the way it reads, with its word count so the model can size the extension. */
export function cardPrompt(card: ExtendCardInput): string {
  const words = card.body.split(/\s+/).filter(Boolean).length
  return [
    `Tag: ${card.tag}`,
    `Cite: ${card.cite || '(none)'}`,
    `Card (${words} words):`,
    card.body,
    ...(card.highlighted ? ['', 'Highlighted:', card.highlighted] : []),
    '',
    'Write the extension.'
  ].join('\n')
}

/**
 * The model's reply as it goes in a cell: one line, no wrapping quotes, and `---that's`
 * written the way the skill asks even if the model spaced it or used an em dash.
 */
export function cleanExtension(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["“”']+|["“”']+$/g, '')
    .replace(/\s*(?:—|–|-{2,})\s*that[’']s\s+/i, "---that's ")
    .trim()
}
