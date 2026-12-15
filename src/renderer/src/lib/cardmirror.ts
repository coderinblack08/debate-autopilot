/**
 * The renderer half of the CardMirror bridge: turning what the plugin sends into cell
 * writes, and finding sent cells again. Pure functions; the wiring lives in App.
 *
 * The wire shapes are the ones shreerammodi/cardmirror-ebb-plugin posts to ebb, so that
 * plugin pointed at this app lays out the same way as our own.
 */
import type { JumpResult } from '../../../shared/bridge'
import { isObject } from '../../../shared/text'
import { speechesFor, type BlockItem, type CardText, type CellSource, type Flow, type Row, type Speech } from './flows'
import { getCell, getSource, type CellChange, type Pos } from './grid'

const MAX_ITEMS = 512
/** Matches the main process's limit on what it will send to Claude. */
const MAX_CARD_CHARS = 50_000
const MAX_SPACE = 10
const HEADINGS = new Set(['pocket', 'hat', 'block'])

export interface FlowItem {
  /** pocket | hat | block | tag | analytic | undertag | cite. Unknown kinds lay out as plain cells. */
  kind: string
  text: string
  /** CardMirror's provenance token for the line. Absent means the cell isn't linked. */
  source?: string
  key?: string
  /** A tag's evidence, when the plugin could read it. */
  card?: CardText
  /** Contained items under a narrowed section header, so Cmd+O can expand it in the grid. */
  children?: FlowItem[]
}

export interface FlowRequest {
  mode: 'column' | 'cell'
  docTitle: string
  items: FlowItem[]
  /** Rows to skip below the send before the next one lands. */
  space: number
  /** The sending plugin reads card bodies. Absent from builds older than Cmd+E on a card. */
  cards?: true
}

/** A card body from the wire, clipped to the size Claude accepts, or undefined if missing or empty. */
function parseCard(raw: unknown): CardText | undefined {
  if (!isObject(raw) || typeof raw.body !== 'string') return undefined
  const body = raw.body.trim().slice(0, MAX_CARD_CHARS).trimEnd()
  if (!body) return undefined
  const highlighted = typeof raw.highlighted === 'string' ? raw.highlighted.trim().slice(0, MAX_CARD_CHARS).trimEnd() : ''
  return highlighted ? { body, highlighted } : { body }
}

function parseItems(rawItems: unknown[], allowChildren: boolean): FlowItem[] | null {
  if (rawItems.length > MAX_ITEMS) return null
  const items: FlowItem[] = []
  for (const raw of rawItems) {
    if (!isObject(raw) || typeof raw.text !== 'string') return null
    const text = raw.text.trim()
    if (!text) continue
    const card = parseCard(raw.card)
    let children: FlowItem[] | undefined
    if (allowChildren && Array.isArray(raw.children) && raw.children.length > 0) {
      const parsed = parseItems(raw.children, false)
      if (parsed && parsed.length > 0) children = parsed
    }
    items.push({
      kind: typeof raw.kind === 'string' ? raw.kind : 'analytic',
      text,
      ...(typeof raw.source === 'string' && raw.source ? { source: raw.source } : {}),
      ...(typeof raw.key === 'string' && raw.key ? { key: raw.key } : {}),
      ...(card ? { card } : {}),
      ...(children ? { children } : {})
    })
  }
  return items
}

export function parseFlowRequest(body: unknown): FlowRequest | null {
  if (!isObject(body) || !Array.isArray(body.items)) return null
  if (body.items.length === 0 || body.items.length > MAX_ITEMS) return null
  const items = parseItems(body.items, true)
  if (!items || items.length === 0) return null
  const space = typeof body.space === 'number' && Number.isFinite(body.space) ? Math.round(body.space) : 0
  return {
    mode: body.mode === 'cell' ? 'cell' : 'column',
    docTitle: typeof body.docTitle === 'string' ? body.docTitle : '',
    items,
    space: Math.min(MAX_SPACE, Math.max(0, space)),
    ...(body.cards === true ? { cards: true as const } : {})
  }
}

const hasTag = (items: readonly FlowItem[]): boolean =>
  items.some((item) => item.kind === 'tag' || (item.children ? hasTag(item.children) : false))

/**
 * True when a send brought tags from a plugin that can't read the cards under them: the
 * build loaded in CardMirror is older than this app, so nothing it sends can be extended.
 */
export const sentWithoutCards = (req: FlowRequest) => !req.cards && hasTag(req.items)

export interface Placement {
  changes: CellChange[]
  /** Cells filled. */
  written: number
  /** Where the cursor goes afterwards, so the next send stacks below this one. */
  next: Pos
}

/**
 * Lay a send out down one column starting at `at`.
 *
 * Column mode gives every item its own cell, except that a cite joins the cell above it
 * as a second line (a tag and its cite are one argument on a flow) and stands alone only
 * when nothing precedes it. Cell mode joins everything into one cell. Either way a cell
 * links back to the first line that went into it, and remembers every line's key so
 * reveal finds it from any of them.
 *
 * A send arrives while the user is looking at another app, so it never writes over text:
 * if it would cover a filled cell, that column's cells from `at` down move below the send
 * instead. Other columns stay where they are.
 */
/** Group extracted items into cell payloads (folding undertags and cites onto their preceding tag). */
function groupItems(items: FlowItem[], mode: 'column' | 'cell'): { lines: string[]; items: FlowItem[] }[] {
  const sent: { lines: string[]; items: FlowItem[] }[] = []
  for (const item of items) {
    const last = sent[sent.length - 1]
    const foldsOntoLast =
      !!last &&
      (mode === 'cell' ||
        item.kind === 'cite' ||
        (item.kind === 'undertag' && last.items[0]?.kind === 'tag' && !last.items.some((i) => i.kind === 'cite')))
    if (foldsOntoLast) {
      last.lines.push(item.text)
      last.items.push(item)
    } else sent.push({ lines: [item.text], items: [item] })
  }
  return sent
}

function citeIndices(items: FlowItem[]): number[] {
  const cites: number[] = []
  let line = 0
  for (const item of items) {
    const n = item.text.split('\n').length
    if (item.kind === 'cite') for (let i = 0; i < n; i++) cites.push(line + i)
    line += n
  }
  return cites
}

/** What a cell keeps about the sent items it was made from: their keys, cites, card, and whether they're headings. */
function groupFields(items: FlowItem[]) {
  const keys = items.flatMap((item) => (item.key ? [item.key] : []))
  const card = items.find((item) => item.card)?.card
  const cites = citeIndices(items)
  return {
    ...(keys.length ? { keys } : {}),
    ...(items.every((item) => HEADINGS.has(item.kind)) ? { heading: true as const } : {}),
    ...(cites.length ? { cites } : {}),
    ...(card ? { card } : {})
  }
}

function toBlockItems(children: FlowItem[]): BlockItem[] {
  return groupItems(children, 'column').map(({ lines, items }) => ({
    text: lines.join('\n'),
    ...(items[0].source ? { token: items[0].source } : {}),
    ...groupFields(items)
  }))
}

export function layoutFlow(req: FlowRequest, at: Pos, rows: Row[], speeches: Speech[]): Placement {
  const sent = groupItems(req.items, req.mode)

  type Cell = { value: string; src: CellSource | null }
  const column: Cell[] = sent.map(({ lines, items }) => {
    const first = items[0]
    const rawChildren = items.flatMap((item) => item.children ?? [])
    const blockItems = rawChildren.length ? toBlockItems(rawChildren) : undefined
    return {
      value: lines.join('\n'),
      src: first.source
        ? {
            token: first.source,
            ...(req.docTitle ? { title: req.docTitle } : {}),
            ...groupFields(items),
            ...(blockItems?.length ? { blockItems } : {})
          }
        : null
    }
  })

  const existing = (r: number): Cell => ({
    value: getCell(rows, speeches, r, at.c),
    src: getSource(rows, speeches, r, at.c) ?? null
  })
  if (sent.some((_, i) => existing(at.r + i).value)) {
    for (let i = 0; i < req.space; i++) column.push({ value: '', src: null })
    for (let r = at.r; r < rows.length; r++) column.push(existing(r))
  }

  return {
    changes: column.map((cell, i) => ({ r: at.r + i, c: at.c, ...cell })),
    written: sent.length,
    next: { r: at.r + sent.length + req.space, c: at.c }
  }
}

export function parseRevealRequest(body: unknown): string[] | null {
  if (!isObject(body)) return null
  const raw = Array.isArray(body.keys) ? body.keys : typeof body.key === 'string' ? [body.key] : null
  if (!raw) return null
  const keys = raw.filter((k): k is string => typeof k === 'string' && k !== '')
  return keys.length ? [...new Set(keys)] : null
}

export interface Match {
  flowId: string
  flowName: string
  pos: Pos
}

/** Every cell carrying one of `keys`, in sidebar order, then top to bottom, then left to right. */
export function findMatches(flows: Flow[], keys: string[]): Match[] {
  const wanted = new Set(keys)
  const matches: Match[] = []
  for (const flow of flows) {
    const speeches = speechesFor(flow.side)
    flow.rows.forEach((row, r) => {
      if (!row.src) return
      speeches.forEach((speech, c) => {
        const src = row.src?.[speech]
        if (
          src?.keys?.some((k) => wanted.has(k)) ||
          src?.blockItems?.some((item) => item.keys?.some((k) => wanted.has(k)))
        ) {
          matches.push({ flowId: flow.id, flowName: flow.name, pos: { r, c } })
        }
      })
    })
  }
  return matches
}

/**
 * Which match to select. Sitting on a match already means the user is walking through
 * them, so step to the one after it and wrap; otherwise start at the first.
 */
export function nextMatch(matches: Match[], here: { flowId: string; pos: Pos } | null): Match {
  const i = here
    ? matches.findIndex((m) => m.flowId === here.flowId && m.pos.r === here.pos.r && m.pos.c === here.pos.c)
    : -1
  return matches[(i + 1) % matches.length]
}

/** What to tell the user when they try to edit a card, which is read-only. */
export const READ_ONLY_MESSAGE = 'Cards from CardMirror are read-only. Delete removes it, ⌘J jumps to the source.'

/** What to tell the user after a jump. Null on success: CardMirror takes focus, which is the feedback. */
export function jumpMessage(result: JumpResult, source: CellSource): string | null {
  if (result.ok) return result.pending ? 'Approve this app in CardMirror to finish the jump.' : null
  const doc = result.docTitle ?? source.title
  switch (result.error) {
    case 'not-running':
      return "CardMirror isn't running."
    case 'doc-not-open':
      return doc ? `Open "${doc}" in CardMirror first.` : 'Open the source document in CardMirror first.'
    case 'not-found':
      return doc ? `That line is no longer in "${doc}".` : 'That line is no longer in the document.'
    case 'not-allowed':
      return 'CardMirror is blocking this app. Allow it under Settings, Plugins, External apps.'
    case 'inserts-disabled':
      return 'CardMirror has external apps turned off under Settings, Plugins, External apps.'
    case 'timeout':
      return 'CardMirror took too long to answer.'
    default:
      return `CardMirror couldn't jump (${result.error}).`
  }
}
