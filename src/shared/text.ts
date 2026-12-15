/** Small text and value helpers used on both sides of IPC. Pure, no imports. */

/** Collapse runs of whitespace to single spaces and trim. */
export const norm = (text: string) => text.replace(/\s+/g, ' ').trim()

/** `norm`, case-folded, for comparing headings and tags. */
export const normKey = (text: string) => norm(text).toLowerCase()

/** `norm`, cut to at most `max` characters with an ellipsis. */
export function clip(text: string, max: number): string {
  const t = norm(text)
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`
}

/** A plain object (not null, not an array), for reading untrusted JSON. */
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** "1 block", "3 blocks". Pass `many` for irregular plurals. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "A", "A and B", "A, B and C"; past `max` names, "A, B, C and 3 more". */
export function listNames(names: string[], max = Infinity): string {
  const shown = names.length > max ? [...names.slice(0, max), `${names.length - max} more`] : names
  return shown.length <= 1 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

/**
 * A card cell's text split into its tag and its cite, given which lines are cites. Each
 * part's lines are joined with spaces.
 */
export function splitCites(text: string, cites: readonly number[] = []): { tag: string; cite: string } {
  const lines = text.split('\n')
  const isCite = new Set(cites)
  const join = (keep: boolean) =>
    lines
      .filter((_, i) => isCite.has(i) === keep)
      .join(' ')
      .trim()
  return { tag: join(false), cite: join(true) }
}

/** The non-cite lines of a card cell with line breaks preserved (e.g. tag + folded undertag). */
export function nonCiteText(text: string, cites: readonly number[] = []): string {
  const isCite = new Set(cites)
  return text
    .split('\n')
    .filter((line, i) => !isCite.has(i) && line.trim() !== '')
    .join('\n')
    .trim()
}

/** The first non-cite line of a card cell (its Heading 4 tag, without any folded undertag). */
export function firstNonCiteLine(text: string, cites: readonly number[] = []): string {
  const isCite = new Set(cites)
  const line = text.split('\n').find((l, i) => !isCite.has(i) && l.trim() !== '')
  return line ? line.trim() : ''
}
