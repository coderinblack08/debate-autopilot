/** Pure helpers for preparing prompts and reading Claude's replies. */

/** A skill file is Markdown with YAML frontmatter; the model only needs the Markdown. */
export function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
}

/** A reply squeezed onto one line, without quotes wrapped around the whole thing. */
export const oneLine = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["“”']+|["“”']+$/g, '')

/**
 * The JSON object in a reply, whether it came bare, inside a ```json fence, or with prose
 * around it. Null when there isn't one that parses.
 */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const start = stripped.indexOf('{')
  const end = stripped.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try {
    const parsed: unknown = JSON.parse(stripped.slice(start, end + 1))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}
