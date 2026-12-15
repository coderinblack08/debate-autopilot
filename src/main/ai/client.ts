import Anthropic from '@anthropic-ai/sdk'
import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

export const MODEL = 'claude-sonnet-5-5'
export const OPUS_MODEL = 'claude-opus-5-5'
export const HAIKU_MODEL = 'claude-haiku-5-5'

// Read the key once, at import time, into this module's closure, and scrub it
// from process.env before any window exists. Renderer and preload processes
// inherit the main process's environment, so a key left in process.env would
// be readable from any preload running with Node access.
//
// In dev the key comes from the repo-root .env (gitignored). It is parsed
// here rather than loaded with process.loadEnvFile() for the same reason:
// loadEnvFile writes into process.env.
const apiKey = readApiKey()

function readApiKey(): string | undefined {
  const fromShell = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  if (fromShell) return fromShell
  if (app.isPackaged) return undefined
  try {
    return parseEnv(readFileSync(join(app.getAppPath(), '.env'), 'utf8')).ANTHROPIC_API_KEY
  } catch {
    return undefined
  }
}

export class NotConfiguredError extends Error {
  constructor() {
    super('No Anthropic API key configured. Set ANTHROPIC_API_KEY in .env.')
  }
}

let client: Anthropic | undefined

export function getClient(): Anthropic {
  if (!apiKey) throw new NotConfiguredError()
  client ??= new Anthropic({ apiKey })
  return client
}
