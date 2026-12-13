import type { ArgumentCell, BlockMatch, MatchBlocksInput } from '../../shared/ai'
import type { BlockInfo, BlockSpeech } from '../../shared/blockfile'

export const MIN_CONFIDENCE = 0.9
const MAX_ARGS = 500
const MAX_BLOCKS = 1_500
const MAX_ABBREV_CHARS = 20_000
const MAX_TEXT_CHARS = 2_000

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Validate renderer-supplied block matching input. Throws TypeError on bad input (IPC -> bad_request). */
export function validateMatchBlocks(input: unknown): MatchBlocksInput {
  if (!isObject(input)) throw new TypeError('matchBlocks input must be an object')

  const speech: BlockSpeech | null = input.speech === '2NC' || input.speech === '1NR' ? input.speech : null
  if (!speech) throw new TypeError('speech must be 2NC or 1NR')

  const flowName = typeof input.flowName === 'string' ? input.flowName.trim().slice(0, 200) : ''

  if (!Array.isArray(input.arguments) || input.arguments.length === 0) {
    throw new TypeError('arguments must be a non-empty array')
  }
  if (input.arguments.length > MAX_ARGS) throw new TypeError('too many 2AC arguments')

  const args: ArgumentCell[] = []
  for (const raw of input.arguments) {
    if (!isObject(raw)) throw new TypeError('each argument must be an object')
    if (typeof raw.row !== 'number' || !Number.isInteger(raw.row) || raw.row < 0) {
      throw new TypeError('argument row must be a non-negative integer')
    }
    if (typeof raw.text !== 'string') throw new TypeError('argument text must be a string')
    const text = raw.text.trim().slice(0, MAX_TEXT_CHARS)
    if (!text) continue
    args.push({ row: raw.row, text, ...(raw.answered === true ? { answered: true } : {}) })
  }
  if (!args.some((a) => !a.answered)) throw new TypeError('at least one unanswered 2AC argument is required')

  if (!Array.isArray(input.blocks) || input.blocks.length === 0) {
    throw new TypeError('blocks must be a non-empty array')
  }
  if (input.blocks.length > MAX_BLOCKS) throw new TypeError('too many blocks in blockfile')

  const blocks: BlockInfo[] = []
  for (const raw of input.blocks) {
    if (!isObject(raw)) throw new TypeError('each block must be an object')
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 0) {
      throw new TypeError('block index must be a non-negative integer')
    }
    if (typeof raw.heading !== 'string' || !raw.heading.trim()) {
      throw new TypeError('block heading is required')
    }
    const pocket = typeof raw.pocket === 'string' && raw.pocket.trim() ? raw.pocket.trim().slice(0, 200) : undefined
    const hat = typeof raw.hat === 'string' && raw.hat.trim() ? raw.hat.trim().slice(0, 200) : undefined
    const tags = Array.isArray(raw.tags)
      ? raw.tags
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .slice(0, 6)
          .map((t) => t.trim().slice(0, 200))
      : undefined
    blocks.push({
      index: raw.index,
      heading: raw.heading.trim().slice(0, MAX_TEXT_CHARS),
      ...(pocket ? { pocket } : {}),
      ...(hat ? { hat } : {}),
      ...(tags && tags.length ? { tags } : {})
    })
  }

  let abbreviations: string | undefined
  if (input.abbreviations !== undefined) {
    if (typeof input.abbreviations !== 'string') throw new TypeError('abbreviations must be a string')
    const trimmed = input.abbreviations.trim()
    if (trimmed.length > MAX_ABBREV_CHARS) throw new TypeError('abbreviations text is too long')
    if (trimmed) abbreviations = trimmed
  }

  return { flowName, speech, arguments: args, blocks, ...(abbreviations ? { abbreviations } : {}) }
}

/** Build the user prompt listing the flow, user abbreviations, 2AC cells, and available Level 3 blocks. */
export function matchBlocksPrompt(input: MatchBlocksInput): string {
  const lines: string[] = [
    `Flow: ${input.flowName || '(unnamed)'}`,
    `Target speech: ${input.speech}`
  ]

  if (input.abbreviations) {
    lines.push('', 'User abbreviations:', input.abbreviations)
  }

  lines.push('', '2AC arguments (match ONLY rows not marked [already answered]):')
  for (const arg of input.arguments) {
    const clean = arg.text.replace(/\s*\n\s*/g, ' / ')
    const status = arg.answered ? ' [already answered]' : ''
    lines.push(`- Row ${arg.row}${status}: ${clean}`)
  }

  lines.push('', 'Available Level 3 blocks in attached blockfile:')
  for (const block of input.blocks) {
    const path = [block.pocket, block.hat].filter(Boolean).join(' > ')
    const prefix = path ? ` (${path})` : ''
    const tags = block.tags?.length ? ` — Tags: ${block.tags.join(' | ')}` : ''
    lines.push(`[${block.index}] ${block.heading}${prefix}${tags}`)
  }

  lines.push('', 'Return JSON with matches meeting >= 0.90 confidence.')
  return lines.join('\n')
}

/**
 * Parse and strictly filter Claude's JSON response:
 * - Accepts raw JSON or JSON wrapped in a ```json code fence.
 * - Drops any entry with confidence < 0.90, unknown row/blockIndex, or already-answered row.
 * - Deduplicates by row, keeping the highest-confidence match.
 */
export function parseMatchBlocksResponse(text: string, input: MatchBlocksInput): BlockMatch[] {
  const stripped = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const start = stripped.indexOf('{')
  const end = stripped.lastIndexOf('}')
  if (start < 0 || end < start) return []

  let parsed: unknown
  try {
    parsed = JSON.parse(stripped.slice(start, end + 1))
  } catch {
    return []
  }

  if (!isObject(parsed) || !Array.isArray(parsed.matches)) return []

  const eligibleRows = new Set(input.arguments.filter((a) => !a.answered).map((a) => a.row))
  const validBlocks = new Set(input.blocks.map((b) => b.index))
  const bestByRow = new Map<number, BlockMatch>()

  for (const raw of parsed.matches) {
    if (!isObject(raw)) continue
    const row = raw.row
    const blockIndex = raw.blockIndex
    const confidence = raw.confidence
    if (typeof row !== 'number' || !Number.isInteger(row) || !eligibleRows.has(row)) continue
    if (typeof blockIndex !== 'number' || !Number.isInteger(blockIndex) || !validBlocks.has(blockIndex)) continue
    if (typeof confidence !== 'number' || !Number.isFinite(confidence)) continue
    // Normalize percentage confidence (e.g. 95) if a model ever returns 0–100 instead of 0–1.
    const normConf = confidence > 1 && confidence <= 100 ? confidence / 100 : confidence
    if (normConf < MIN_CONFIDENCE || normConf > 1) continue

    const prev = bestByRow.get(row)
    if (!prev || normConf > prev.confidence) {
      bestByRow.set(row, { row, blockIndex, confidence: Math.round(normConf * 1000) / 1000 })
    }
  }

  return [...bestByRow.values()].sort((a, b) => a.row - b.row)
}
