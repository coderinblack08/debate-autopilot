/** The app's side of the server in server/: requests that carry an access code. */
import { app, net } from 'electron'
import type { AiResult } from '../../shared/ai'
import { SERVER_URL } from '../../shared/release'
import { isObject } from '../../shared/text'
import { aiFail } from './dispatch'

/** Matching a big blockfile can take Claude a minute or two. */
const TIMEOUT_MS = 5 * 60_000

export async function callServer(path: string, input: unknown, code: string): Promise<AiResult<unknown>> {
  let response: Response
  try {
    // Electron's fetch rather than Node's: it uses the system's proxy and certificates, which
    // school networks rely on.
    response = await net.fetch(`${SERVER_URL}/v1/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${code}`, 'content-type': 'application/json', 'x-app-version': app.getVersion() },
      body: JSON.stringify(input ?? null),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (error) {
    console.error(`[server:${path}]`, error)
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return aiFail('offline', timedOut ? 'Claude took too long to answer.' : "Couldn't reach the server. Check your connection.")
  }
  const body: unknown = await response.json().catch(() => null)
  if (isObject(body) && typeof body.ok === 'boolean') return body as unknown as AiResult<unknown>
  return aiFail('upstream', `The server had a problem (${response.status}). Try again shortly.`)
}
