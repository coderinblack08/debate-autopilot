import Anthropic from '@anthropic-ai/sdk'
import { app, net } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import type { AiResult } from '../../shared/ai'
import { toFailure } from './dispatch'

// Released apps ship without an API key: they use the access code or the key their user enters
// (see access.ts). A development build uses the key in the repo-root .env (gitignored), so
// prompts can be changed without deploying.
//
// Read the key once, at import time, into this module's closure, and scrub it from
// process.env before any window exists. Renderer and preload processes inherit the main
// process's environment, so a key left there would be readable from any preload running with
// Node access. .env is parsed here rather than with process.loadEnvFile(), which writes into
// process.env, for the same reason.
const apiKey = readApiKey()

function readApiKey(): string | undefined {
  const fromShell = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  if (app.isPackaged) return undefined
  if (fromShell) return fromShell
  try {
    return parseEnv(readFileSync(join(app.getAppPath(), '.env'), 'utf8')).ANTHROPIC_API_KEY
  } catch {
    return undefined
  }
}

let client: Anthropic | undefined

/** A client using the key in the developer's .env, or null in a released app. */
export function devClient(): Anthropic | null {
  if (!apiKey) return null
  client ??= new Anthropic({ apiKey })
  return client
}

/**
 * A client using the API key the user entered. Electron's fetch rather than Node's: it uses
 * the system's proxy and certificates, which school networks rely on.
 */
export const clientFor = (key: string) =>
  new Anthropic({ apiKey: key, fetch: (url, init) => net.fetch(url instanceof URL ? url.href : url, init) })

/** Try a key on a request that costs nothing. Returns what went wrong, or null if it's good. */
export async function checkKey(key: string): Promise<AiResult<never> | null> {
  try {
    await clientFor(key).models.list({ limit: 1 }, { timeout: 20_000, maxRetries: 1 })
    return null
  } catch (error) {
    console.error('[access]', error)
    return toFailure(error)
  }
}
