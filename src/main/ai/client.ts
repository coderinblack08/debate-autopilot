import Anthropic from '@anthropic-ai/sdk'
import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

// Released apps never hold an API key: they call the server with the user's access code
// (see server.ts). Only a development build can talk to Claude directly, with the key in the
// repo-root .env (gitignored), so prompts can be changed without deploying.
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

/** A client using the developer's own key, or null when this copy should go through the server. */
export function localClient(): Anthropic | null {
  if (!apiKey) return null
  client ??= new Anthropic({ apiKey })
  return client
}
