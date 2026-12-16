/** The app's side of the server in server/: the saved access code, and requests that carry it. */
import { app, net } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AccessInfo, AiResult } from '../../shared/ai'
import { SERVER_URL } from '../../shared/release'
import { isObject } from '../../shared/text'
import { aiFail } from './dispatch'

/** Matching a big blockfile can take Claude a minute or two. */
const TIMEOUT_MS = 5 * 60_000

// Kept in a file only this user can read. The Keychain would be the usual place, but it ties
// an item to the app's signature, and ours changes with every release, so macOS would ask for
// the login password after each update.
const codePath = () => join(app.getPath('userData'), 'access-code')

function savedCode(): string | null {
  try {
    return readFileSync(codePath(), 'utf8').trim() || null
  } catch {
    return null
  }
}

/** Call the server with the saved access code (or `code`, to try out a new one). */
export async function callServer(path: string, input?: unknown, code = savedCode()): Promise<AiResult<unknown>> {
  if (!code) return aiFail('no_access', 'Enter your access code to use Claude.')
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

/** Check a code with the server and keep it if it's good. */
export async function saveAccessCode(input: unknown): Promise<AiResult<AccessInfo>> {
  // Headers can't carry arbitrary text, and codes are only ever letters, digits and dashes.
  const code = typeof input === 'string' ? input.trim().toLowerCase() : ''
  if (!/^[a-z0-9-]{8,64}$/.test(code)) return aiFail('no_access', "That doesn't look like an access code.")
  const result = (await callServer('access', null, code)) as AiResult<AccessInfo>
  if (result.ok) {
    rmSync(codePath(), { force: true }) // so `mode` applies even if the file was already there
    writeFileSync(codePath(), code, { mode: 0o600 })
  }
  return result
}
