/**
 * Types shared across the main process, preload, and renderer for backfilling speeches
 * from uploaded `.docx` speech documents. Type-only on purpose so importing this never
 * pulls Node or JSZip code across a process boundary.
 */
import type { CardText, Side, Speech } from '../../renderer/src/lib/flows'

/** Speeches that currently support backfilling. */
export type BackfillSpeech = Extract<Speech, '1NC'>

/** One entry written into a flow cell, in document order. */
export type SpeechItem =
  | { kind: 'heading'; text: string }
  | { kind: 'card'; tag: string; cite?: string; card?: CardText }
  | { kind: 'analytic'; text: string }

/**
 * One line of the document's outline: a pocket, hat or block heading (levels 1 to 3), a
 * card (a Heading 4 tag with its cite and evidence), or an analytic.
 */
export type SpeechBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | Exclude<SpeechItem, { kind: 'heading' }>

/** A position or case page, ready to write into one flow's speech column. */
export interface SpeechSection {
  id: string
  /** The position's name: the flow it goes to, or the name of the flow it creates. */
  title: string
  /** Which side a new flow for it belongs to. */
  hintSide: Side
  items: SpeechItem[]
}

/** An uploaded speech document, read into a flat outline. */
export interface ParsedSpeech {
  /** File name without extension (e.g. "1NC vs Wake"). */
  docTitle: string
  /** Original file name (e.g. "1NC vs Wake.docx"). */
  fileName: string
  blocks: SpeechBlock[]
}

/** One position in a backfill plan: a run of outline blocks and where it goes. */
export interface PlannedPosition {
  /** First and last outline index, inclusive. */
  start: number
  end: number
  /** Name for a new flow. Ignored when `flowId` names an existing flow. */
  name: string
  side: Side
  /** An existing flow to write into, or null for a new flow. */
  flowId: string | null
}

/** How an outline splits into positions, and which blocks are structure rather than content. */
export interface BackfillPlan {
  positions: PlannedPosition[]
  /** Outline indices left out of every flow: the document title, wrappers like "OFF", placeholder "1NC" headings. */
  omit: number[]
}
