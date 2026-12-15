export type Side = 'aff' | 'neg'

export type Speech = '1AC' | '1NC' | '2AC' | '2NC' | '1NR' | '1AR' | '2NR' | '2AR'

/** An attached CardMirror / Word (.docx) blockfile used to match 2AC answers and export 2NC/1NR speeches. */
export interface FlowAttachment {
  path: string
  /** File name without `.docx`, for display and provenance titles. */
  name: string
}

/** Reference to a Level 3 block inside an attached `.docx` file, for lossless speech export. */
export interface BlockRef {
  path: string
  index: number
  heading: string
}

export interface Flow {
  id: string
  name: string
  side: Side
  /** Spreadsheet rows; each row maps a speech column to that cell's text. */
  rows: Row[]
  /** Optional attached CardMirror / `.docx` blockfile for this flow. */
  attachment?: FlowAttachment
}

/** One flowable item stored inside a block header, ready to expand into its own row on Cmd+O. */
export interface BlockItem {
  text: string
  /** CardMirror provenance token for this item, when it came from CardMirror. */
  token?: string
  /** Equality keys for Reveal in Autopilot. */
  keys?: string[]
  /** Nested sub-heading (e.g. a block inside a hat), rendered bold. */
  heading?: boolean
  /** Line indices of cites in `text`, rendered muted under the tag. */
  cites?: number[]
  /** The card's evidence, so Cmd+E can extend this expanded cell. */
  card?: CardText
}

/** Where a cell's text came from in a CardMirror document, so the flow can find its way back. */
export interface CellSource {
  /** CardMirror's provenance token. Opaque: stored, and handed back verbatim to jump. */
  token: string
  /** Equality keys minted by the sending plugin, one per line folded into the cell. Reveal matches on these. */
  keys?: string[]
  /** Title of the document it came from, for messages. */
  title?: string
  /** Pockets, hats and blocks render bold, the way they read in the document. */
  heading?: boolean
  /** Which lines of the cell's text are cites, by index, so they render muted under the tag. */
  cites?: number[]
  /** The card's evidence, read from the document when it was sent, so Cmd+E can extend it. */
  card?: CardText
  /** The Level 3 block in an attached `.docx` file this cell was matched from. */
  block?: BlockRef
  /** Contained items sent with a CardMirror block header, so Cmd+O can expand it directly. */
  blockItems?: BlockItem[]
  /** Set on an expanded block header cell; matches `parentBlockId` on every expanded child cell. */
  expandedBlockId?: string
  /** Set on a cell created by expanding a block; matches the header's `expandedBlockId`. */
  parentBlockId?: string
  /** Source `.docx` path for an expanded `.docx` child cell, so Cmd+J opens the source file. */
  docPath?: string
}

/** A card's body as the CardMirror plugin reads it. */
export interface CardText {
  body: string
  /** The highlighted words, in order, when the card is highlighted. */
  highlighted?: string
}

export type Row = Partial<Record<Speech, string>> & {
  /**
   * Provenance for this row's cells. It lives on the row so it follows the text through
   * row inserts, deletes, undo and persistence. Only non-empty cells have an entry.
   */
  src?: Partial<Record<Speech, CellSource>>
  /**
   * Highlighted cells (Cmd+H). Like a spreadsheet's fill color it's formatting, not content:
   * it lives on the row so it moves with row inserts and deletes, and clearing a cell's text
   * leaves it highlighted.
   */
  hl?: Partial<Record<Speech, true>>
  /**
   * Cells that extend an argument from the same team's previous speech (Cmd+E), drawn with
   * a leading arrow. It asserts where the text came from, like `src`: emptying the cell or
   * typing over it drops the mark, editing it keeps it.
   */
  ext?: Partial<Record<Speech, true>>
}

export const SPEECHES: Speech[] = ['1AC', '1NC', '2AC', '2NC', '1NR', '1AR', '2NR', '2AR']

/** Which team gives a speech: constructives/rebuttals ending in A are aff, N are neg. */
export function speechSide(speech: Speech): Side {
  return speech[1] === 'A' ? 'aff' : 'neg'
}

const NEG_SPEECHES: Speech[] = SPEECHES.slice(1)

/**
 * Aff flows (case) start at the 1AC; neg flows (off-case) start at the 1NC. The same array
 * every call for a side, so it's safe as a memo or effect dependency. Don't mutate it.
 */
export function speechesFor(side: Side): Speech[] {
  return side === 'aff' ? SPEECHES : NEG_SPEECHES
}

/**
 * The column a speech occupies on a flow of this side. Off-case flows have no 1AC column,
 * so the 1AC lands on their first column, the speech that answers it.
 */
export function speechColumn(side: Side, speech: Speech): number {
  return Math.max(0, speechesFor(side).indexOf(speech))
}

export function newFlow(side: Side, existing: Flow[]): Flow {
  const count = existing.filter((f) => f.side === side).length + 1
  return {
    id: crypto.randomUUID(),
    name: side === 'aff' ? `Adv ${count}` : `Off ${count}`,
    side,
    rows: []
  }
}

/** Whether a flow has nothing in its cells (no non-whitespace text and no highlights). */
export function isBlankFlow(flow: Flow): boolean {
  const speeches = speechesFor(flow.side)
  return flow.rows.every((row) => speeches.every((s) => !row[s]?.trim() && !row.hl?.[s]))
}
