/**
 * How this copy of the app gets to Claude: an access code for the server in server/, or the
 * user's own Anthropic API key. At most one is saved; entering either replaces the other.
 */
import { app } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isApiKey, type AiResult, type SavedAccess } from '../../shared/ai'
import { checkKey } from './client'
import { aiFail } from './dispatch'
import { callServer } from './server'

export interface Access {
  kind: 'code' | 'key'
  value: string
}

// Kept in files only this user can read. The Keychain would be the usual place, but it ties
// an item to the app's signature, and ours changes with every release, so macOS would ask for
// the login password after each update. A key gets its own file so that nothing that reads
// the code, including an older version of the app, can send a key to the server.
const FILES = { code: 'access-code', key: 'anthropic-api-key' } as const
const pathOf = (kind: Access['kind']) => join(app.getPath('userData'), FILES[kind])

export function savedAccess(): Access | null {
  for (const kind of ['key', 'code'] as const) {
    try {
      const value = readFileSync(pathOf(kind), 'utf8').trim()
      if (value) return { kind, value }
    } catch {
      // Not saved.
    }
  }
  return null
}

function keep({ kind, value }: Access) {
  rmSync(pathOf(kind), { force: true }) // so `mode` applies even if the file was already there
  writeFileSync(pathOf(kind), value, { mode: 0o600 })
  rmSync(pathOf(kind === 'key' ? 'code' : 'key'), { force: true })
}

/** Check what the user typed, with Anthropic if it's a key and the server if it's a code, and keep it if it's good. */
export async function saveAccess(input: unknown): Promise<AiResult<SavedAccess>> {
  const text = typeof input === 'string' ? input.trim() : ''
  if (isApiKey(text)) {
    const problem = await checkKey(text)
    if (problem) return problem
    keep({ kind: 'key', value: text })
    return { ok: true, data: { kind: 'key' } }
  }
  // Headers can't carry arbitrary text, and codes are only ever letters, digits and dashes.
  const code = text.toLowerCase()
  if (!/^[a-z0-9-]{8,64}$/.test(code)) return aiFail('no_access', "That doesn't look like an access code or an API key.")
  const result = (await callServer('access', null, code)) as AiResult<{ name: string }>
  if (!result.ok) return result
  keep({ kind: 'code', value: code })
  return { ok: true, data: { kind: 'code', name: result.data.name } }
}
