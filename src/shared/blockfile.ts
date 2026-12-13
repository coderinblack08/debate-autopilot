/**
 * Shared types for attached CardMirror / Word (.docx) blockfiles and speech export.
 * Type-only on purpose so importing this never pulls runtime code across Electron's IPC boundary.
 */
import type { Side, Speech } from '../renderer/src/lib/flows'

export type BlockSpeech = '2NC' | '1NR'

/** A Level 3 heading (Block) parsed from an attached .docx blockfile. */
export interface BlockInfo {
  /** 0-based index of this block in document order. */
  index: number
  /** Plain text of the Level 3 heading. */
  heading: string
  /** Enclosing Level 1 (Pocket) heading, if any. */
  pocket?: string
  /** Enclosing Level 2 (Hat) heading, if any. */
  hat?: string
  /** First few Level 4 (Tag) headings under this block, to help disambiguate matching. */
  tags?: string[]
  /** CardMirror provenance token (`cmsrc1.…`) when the source `.docx` carries CardMirror metadata. */
  token?: string
}

/** What the main process returns after picking or reading an attached .docx blockfile. */
export interface BlockfileSummary {
  path: string
  /** File name without `.docx`, for display and provenance titles. */
  name: string
  blocks: BlockInfo[]
}

/** One flowable item inside a Level 3 block (a card with tag/cite/body, an analytic, or a sub-heading). */
export interface BlockContentItem {
  /** Text shown in the cell (for cards: tag + "\n" + cite when a cite exists). */
  text: string
  /** Line indices of cites in `text`, so they render muted under the tag. */
  cites?: number[]
  /** Sub-heading inside a larger section (renders bold). */
  heading?: boolean
  /** Card evidence (body + optional highlighted text), so Cmd+E can extend this cell. */
  card?: { body: string; highlighted?: string }
  /** CardMirror provenance token (`cmsrc1.…`) when the source `.docx` carries CardMirror metadata. */
  token?: string
}

/** Optional target inside an attached `.docx` when jumping to a block or expanded item. */
export interface BlockJumpTarget {
  blockIndex?: number
  heading?: string
  text?: string
}

/** What the main process returns when expanding a Level 3 block from an attached `.docx` file. */
export interface ReadBlockResult {
  /** Resolved 0-based Level 3 block index in the `.docx` file. */
  blockIndex: number
  /** Resolved Level 3 heading text in the `.docx` file. */
  heading: string
  /** Every analytic and card inside the block, in document order. */
  items: BlockContentItem[]
}

/** One cell in a 2NC/1NR column, in row order, ready to export into a new .docx speech document. */
export type ExportItem =
  | {
      kind: 'block'
      /** Absolute path to the attached .docx file this block came from. */
      docPath: string
      /** 0-based Level 3 block index in that file when matched. */
      blockIndex: number
      /** Level 3 heading text (used as fallback if the file was edited and the index moved). */
      heading: string
    }
  | {
      kind: 'cardmirror'
      text: string
      heading?: boolean
      cites?: number[]
      title?: string
      card?: { body: string; highlighted?: string }
      /** Attached .docx on this flow, if any, so a matching CardMirror heading/tag can splice losslessly. */
      attachedPath?: string
    }
  | {
      kind: 'text'
      text: string
      extended?: boolean
    }

export interface ExportSection {
  flowName: string
  side?: Side
  /** Formatted Verbatim/CardMirror Hat (Heading 2) title, e.g. "T---Minerals". */
  hat?: string
  attachedPath?: string
  items: ExportItem[]
}

export interface ExportSpeechRequest {
  speech: Speech
  /** Suggested filename without `.docx`. */
  suggestedName: string
  sections: ExportSection[]
}

export interface ExportResult {
  path: string
  name: string
  itemCount: number
  /** Blocks whose source .docx was missing or no longer contained that block (fell back to heading text). */
  missingBlocks: number
}
