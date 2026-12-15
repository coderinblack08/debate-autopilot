/**
 * Every toast the plugin shows. A toast is the only way to tell the user anything, so each
 * one says what happened and what to do about it rather than surfacing an error code.
 */

export const EXTRACT_ERRORS: Record<ExtractError['error'], string> = {
  'no-heading-at-cursor': 'Put the cursor in a card or under a heading first.',
  'no-active-doc': 'Open a document first.',
  'empty-selection': 'Nothing in that selection to send.'
}

type TransportError = Extract<FlowPostResult, { ok: false }>['error']

const TRANSPORT_ERRORS: Record<TransportError, string> = {
  'no-such-app': 'Debate Autopilot has never run on this machine. Launch it once so it registers.',
  'app-not-running': "Debate Autopilot isn't running. Start it and try again.",
  timeout: 'Debate Autopilot took too long to answer.',
  'bad-response': 'Debate Autopilot sent a reply CardMirror could not read.',
  unsupported: 'This CardMirror build cannot reach flow apps.'
}

/** Error codes the app answers with. */
const APP_ERRORS: Record<string, string> = {
  'no-active-sheet': 'Add a flow in Debate Autopilot first.',
  'no-window': 'Open a Debate Autopilot window first.',
  'bad-request': 'Debate Autopilot could not read that request. The plugin and the app may be out of step.',
  timeout: 'Debate Autopilot took too long to answer.',
  unauthorized: 'Debate Autopilot refused the connection. Restart it, then try again.'
}

const field = <T>(body: unknown, key: string, is: (v: unknown) => v is T): T | undefined => {
  if (typeof body !== 'object' || body === null) return undefined
  const value = (body as Record<string, unknown>)[key]
  return is(value) ? value : undefined
}
const isString = (v: unknown): v is string => typeof v === 'string'
const isNumber = (v: unknown): v is number => typeof v === 'number'
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString)

/** The app's answer when it said ok, or the toast explaining why it didn't. */
function answer(result: FlowPostResult): { body: unknown } | { failed: string } {
  if (!result.ok) return { failed: TRANSPORT_ERRORS[result.error] }
  if (result.status === 200 && field(result.body, 'ok', (v): v is true => v === true)) return { body: result.body }
  const code = field(result.body, 'error', isString)
  if (code) return { failed: APP_ERRORS[code] ?? `Debate Autopilot reported: ${code}.` }
  return { failed: `Debate Autopilot answered HTTP ${result.status}.` }
}

const cells = (n: number) => (n === 1 ? '1 cell' : `${n} cells`)
const cards = (n: number) => (n === 1 ? '1 card' : `${n} cards`)

export function sendToast(result: FlowPostResult, missingEvidence = 0): string {
  const reply = answer(result)
  if ('failed' in reply) return reply.failed
  const sheet = field(reply.body, 'sheet', isString) ?? 'Debate Autopilot'
  const written = field(reply.body, 'written', isNumber)
  const base = written === undefined ? `Sent to ${sheet}` : `Sent ${cells(written)} to ${sheet}`
  if (missingEvidence > 0) {
    return `${base} (${cards(missingEvidence)} had no readable evidence for ⌘E).`
  }
  return `${base}.`
}

export function revealToast(result: FlowPostResult): string {
  const reply = answer(result)
  if ('failed' in reply) return reply.failed
  const matches = field(reply.body, 'matches', isNumber) ?? 0
  if (matches === 0) return 'Not on the flow.'
  const sheets = field(reply.body, 'sheets', isStrings) ?? []
  if (sheets.length === 0) return `${cells(matches)} on the flow.`
  if (sheets.length === 1) return `${cells(matches)} on ${sheets[0]}.`
  return `${cells(matches)} across ${sheets.join(', ')}.`
}
