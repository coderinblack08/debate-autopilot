/**
 * The `.flow` file: one round, holding every sheet (aff case, each off-case position) the
 * user flowed in it. It's plain, pretty-printed JSON so it diffs and survives a text editor,
 * and it carries a version so files from older builds keep loading after the schema moves.
 *
 * The document's name is its file name, so renaming it in Finder renames it in the app.
 */
import type { Flow, Row, Side } from '../renderer/src/lib/flows'
import { isObject } from './text'

export const FLOW_EXTENSION = 'flow'
export const FLOW_FORMAT = 'debate-autopilot/flow'
const FLOW_VERSION = 1

/** What the renderer edits. */
export interface FlowDocument {
  sheets: Flow[]
  /** The sheet that was open when the file was last saved, so reopening resumes there. */
  activeSheet: string | null
  /** Free-form round notes or judge RFD, shown in the floating sticky note. */
  notes?: string
}

/** An open document: its content plus where it lives. */
export interface OpenDocument {
  path: string
  /** File name without the extension. */
  name: string
  doc: FlowDocument
}

/** An entry in the start screen's recent list. */
export interface RecentDocument {
  path: string
  name: string
  /** Epoch ms. */
  openedAt: number
  /** Containing folder for display (`~/…`), unless it's the default folder. Filled in when listed. */
  folder?: string
}

export type DocResult<T> = { ok: true; value: T } | { ok: false; error: string }

export const ok = <T>(value: T): DocResult<T> => ({ ok: true, value })
export const fail = (error: string): DocResult<never> => ({ ok: false, error })

export function emptyDocument(): FlowDocument {
  return { sheets: [], activeSheet: null }
}

export function serializeDocument(doc: FlowDocument): string {
  const file = {
    format: FLOW_FORMAT,
    version: FLOW_VERSION,
    activeSheet: doc.activeSheet,
    sheets: doc.sheets,
    ...(doc.notes ? { notes: doc.notes } : {})
  }
  return JSON.stringify(file, null, 2) + '\n'
}

/**
 * `serializeDocument`, for a document that changes a little at a time: each sheet's text is
 * kept from the last call while the sheet is the same object, so an edit only re-serializes
 * the sheet it touched. The app replaces a sheet whenever it changes and never mutates one,
 * which is what makes identity a safe cache key. The output is byte-for-byte the same.
 */
export function documentSerializer(): (doc: FlowDocument) => string {
  const cache = new WeakMap<Flow, string>()
  const sheetText = (sheet: Flow) => {
    let text = cache.get(sheet)
    if (text === undefined) {
      // JSON strings escape their newlines, so every raw newline is a line break to indent
      // to where a sheet sits inside the file's `sheets` array.
      text = JSON.stringify(sheet, null, 2).replace(/\n/g, '\n    ')
      cache.set(sheet, text)
    }
    return text
  }
  return (doc) => {
    // The envelope with no sheets, then the cached sheets spliced into its empty array. The
    // first `"sheets": []` is the key itself: the values before it can't contain one.
    const envelope = serializeDocument({ ...doc, sheets: [] })
    if (!doc.sheets.length) return envelope
    const slot = '"sheets": []'
    const at = envelope.indexOf(slot) + slot.length - 1
    const sheets = '\n    ' + doc.sheets.map(sheetText).join(',\n    ') + '\n  '
    return envelope.slice(0, at) + sheets + envelope.slice(at)
  }
}

/**
 * Read a `.flow` file's text. Lenient about individual sheets (a malformed one is dropped
 * rather than failing the whole round), strict about the envelope, so a random JSON file
 * isn't mistaken for a flow.
 */
export function parseDocument(text: string): DocResult<FlowDocument> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: "This file isn't a flow (it isn't valid JSON)." }
  }
  if (!isObject(raw) || raw.format !== FLOW_FORMAT) return { ok: false, error: "This file isn't a flow." }
  if (typeof raw.version !== 'number' || raw.version > FLOW_VERSION) {
    return { ok: false, error: 'This flow was saved by a newer version of the app.' }
  }

  const seen = new Set<string>()
  const sheets: Flow[] = []
  for (const s of Array.isArray(raw.sheets) ? raw.sheets : []) {
    const sheet = parseSheet(s)
    if (!sheet) continue
    // Ids key undo history and selection, so a hand-edited duplicate gets a fresh one.
    if (seen.has(sheet.id)) sheet.id = crypto.randomUUID()
    seen.add(sheet.id)
    sheets.push(sheet)
  }
  const active = typeof raw.activeSheet === 'string' && seen.has(raw.activeSheet) ? raw.activeSheet : null
  const notes = typeof raw.notes === 'string' && raw.notes ? raw.notes : undefined
  return { ok: true, value: { sheets, activeSheet: active ?? sheets[0]?.id ?? null, ...(notes && { notes }) } }
}

function parseSheet(s: unknown): Flow | null {
  if (!isObject(s)) return null
  const side: Side | null = s.side === 'aff' || s.side === 'neg' ? s.side : null
  if (!side || !Array.isArray(s.rows)) return null
  const attachment =
    isObject(s.attachment) &&
    typeof s.attachment.path === 'string' &&
    s.attachment.path &&
    typeof s.attachment.name === 'string' &&
    s.attachment.name
      ? { path: s.attachment.path, name: s.attachment.name }
      : undefined
  return {
    id: typeof s.id === 'string' && s.id ? s.id : crypto.randomUUID(),
    name: typeof s.name === 'string' ? s.name : side === 'aff' ? 'Aff' : 'Off',
    side,
    // Rows keep whatever they hold; a non-object row becomes an empty one so row indices
    // (and anything pointing at them) stay where they were.
    rows: s.rows.map((r): Row => (isObject(r) ? (r as Row) : {})),
    ...(attachment ? { attachment } : {})
  }
}

/** Newest first, one entry per path, capped. */
export function addRecent(list: RecentDocument[], entry: RecentDocument, limit = 20): RecentDocument[] {
  return [entry, ...list.filter((r) => r.path !== entry.path)].slice(0, limit)
}

/** "3m ago", "Yesterday", "Dec 3": how the start screen dates a recent file. */
export function relativeTime(then: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - then) / 1000))
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  const a = new Date(then)
  const b = new Date(now)
  const days = Math.round(
    (new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime() -
      new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()) /
      86_400_000
  )
  if (days === 0) return `${Math.floor(s / 3600)}h ago`
  if (days === 1) return 'Yesterday'
  if (days < 7) return a.toLocaleDateString('en-US', { weekday: 'long' })
  return a.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(a.getFullYear() !== b.getFullYear() && { year: 'numeric' })
  })
}

/** A name that's safe as a file name on macOS and Windows, or null if nothing is left. */
export function cleanFileName(name: string): string | null {
  const cleaned = name
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\.flow$/i, '')
    .trim()
    .replace(/^\.+/, '')
  return cleaned ? cleaned.slice(0, 120) : null
}

/** Menu commands the main process forwards to the renderer: the File menu's, then the app's own. */
export type MenuCommand =
  | 'new'
  | 'open'
  | 'import'
  | 'rename'
  | 'save-as'
  | 'reveal'
  | 'close'
  | 'access-code'
  | 'check-updates'
  | 'install-update'
