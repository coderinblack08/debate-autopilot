// The contract between the app and the AI backend, which runs on the server (server/).
// Add a route by adding an entry here and a matching handler in
// src/main/ai/routes.ts; the compiler will flag whichever side is missing.
//
// Released apps of every age call the deployed server, so a change here has to keep working
// for the versions already out there: add optional fields, don't rename or require them.
//
// Only plain JSON belongs in these types: they cross IPC and HTTP. Never put credentials or SDK objects here.
import type { BackfillPlan, BackfillSpeech } from './backfill/types'
import type { Side, Speech } from '../renderer/src/lib/flows'
import type { BlockInfo, BlockSpeech } from './blockfile'

export interface AiRoutes {
  /** Write the extension a debater reads to carry a card into a later speech. */
  extendCard: {
    input: ExtendCardInput
    output: { text: string }
  }
  /** Match 2AC flow cells to Level 3 block headers in an attached blockfile (2NC / 1NR only). */
  matchBlocks: {
    input: MatchBlocksInput
    output: MatchBlocksOutput
  }
  /** Split an uploaded speech's outline into positions and say which flow each goes to. */
  planBackfill: {
    input: PlanBackfillInput
    output: BackfillPlan
  }
  /** Turn exported flows' names into Verbatim-style Hat headings. Null when the reply wasn't usable. */
  formatHats: {
    input: FormatHatsInput
    output: { hats: string[] | null }
  }
}

export interface HatFlow {
  name: string
  side?: Side
  /** The flow's first few arguments, so a vague name can still be read. */
  sample: string
}

export interface FormatHatsInput {
  speech: Speech
  flows: HatFlow[]
}

/** One outline line as Claude sees it: headings, card tags and cites, analytics. Never card bodies. */
export type OutlineEntry =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'card'; tag: string; cite?: string }
  | { kind: 'analytic'; text: string }

/** A flow already in the round, with a few of its cells so a vague name can still be matched. */
export interface FlowSummary {
  id: string
  name: string
  side: Side
  /** The first few cells of its first column (the 1AC on case, the 1NC off case). */
  notes: string[]
}

export interface PlanBackfillInput {
  speech: BackfillSpeech
  outline: OutlineEntry[]
  flows: FlowSummary[]
}

/** A card as CardMirror sent it: the tag and cite from the flow cell, the body from the document. */
export interface ExtendCardInput {
  tag: string
  cite: string
  body: string
  /** The highlighted (read) words of the body, when the card is highlighted. */
  highlighted?: string
}

/** One non-empty 2AC cell on the flow. */
export interface ArgumentCell {
  row: number
  text: string
  /** True when the target speech cell on this row already has text (context only; do not match). */
  answered?: boolean
}

export interface MatchBlocksInput {
  flowName: string
  speech: BlockSpeech
  arguments: ArgumentCell[]
  blocks: BlockInfo[]
  /** User's freeform natural-language abbreviations (e.g. "pdb = perm do both"). */
  abbreviations?: string
}

export interface BlockMatch {
  row: number
  blockIndex: number
  confidence: number
}

export interface MatchBlocksOutput {
  matches: BlockMatch[]
}

export type AiRouteName = keyof AiRoutes
export type AiInput<K extends AiRouteName> = AiRoutes[K]['input']
export type AiOutput<K extends AiRouteName> = AiRoutes[K]['output']

export type AiErrorCode =
  /** No access code or API key yet, or the one there is was turned down. */
  | 'no_access'
  /** This person's monthly allowance is used up. */
  | 'over_limit'
  /** Couldn't reach the server, or Claude. */
  | 'offline'
  /** Anthropic rejected the API key. */
  | 'not_configured'
  | 'unknown_route'
  | 'bad_request'
  | 'rate_limited'
  | 'refused'
  | 'upstream'
  | 'internal'

export type AiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: AiErrorCode; message: string } }

/** What was saved: an access code, and whose it is, or the user's own API key. */
export type SavedAccess = { kind: 'code'; name: string } | { kind: 'key' }

/** Whether this is an Anthropic API key rather than an access code. */
export const isApiKey = (text: string): boolean => /^sk-ant-[\w-]+$/.test(text)
