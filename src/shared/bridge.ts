/**
 * Types shared by the main process, the preload and the renderer for the CardMirror bridge.
 * Type-only on purpose, so importing this never pulls code across a process boundary.
 */

/** What the renderer answers to an inbound bridge request; main relays it as the HTTP response. */
export interface BridgeReply {
  status: number
  body: Record<string, unknown>
}

/**
 * The outcome of asking CardMirror to jump to a source token.
 * `pending` means CardMirror is showing its consent prompt and will run the jump if the user allows it.
 */
export type JumpResult =
  | { ok: true; pending?: boolean }
  | { ok: false; error: string; docTitle?: string }
