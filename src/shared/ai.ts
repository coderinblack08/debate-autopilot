// The contract between the renderer and the AI backend in the main process.
// Add a route by adding an entry here and a matching handler in
// src/main/ai/routes.ts; the compiler will flag whichever side is missing.
//
// Only plain, structured-cloneable data belongs in these types: they cross
// the IPC boundary. Never put credentials or SDK objects here.

import type { BlockInfo, BlockSpeech } from './blockfile'

export interface AiRoutes {
  ask: {
    input: { prompt: string; system?: string }
    output: { text: string }
  }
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
