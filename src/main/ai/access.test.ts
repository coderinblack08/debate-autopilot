import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVER_URL } from '../../shared/release'

// Enough of Electron to save access and make requests, without a window or the network.
const h = vi.hoisted(() => ({
  dir: '',
  requests: [] as { url: string; headers: Headers }[],
  respond: (_url: string): Response => new Response(null, { status: 500 })
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => h.dir, getVersion: () => '0.1.1' },
  net: {
    fetch: async (url: string, init: RequestInit) => {
      h.requests.push({ url, headers: new Headers(init.headers) })
      return h.respond(url)
    }
  }
}))

import { saveAccess, savedAccess } from './access'
import { runAi } from './run'

const KEY = 'sk-ant-' + 'test-Key_1'
const CODE = 'abcd-efgh-jkmn-pqrs'
const codeFile = () => join(h.dir, 'access-code')
const keyFile = () => join(h.dir, 'anthropic-api-key')
const anthropicError = (status: number, type: string, message: string) =>
  Response.json({ type: 'error', error: { type, message } }, { status })
const extend = () => runAi('extendCard', { tag: 'Made-up tag', body: 'Made-up card.' } as never)

describe('access', () => {
  beforeEach(() => {
    h.dir = mkdtempSync(join(tmpdir(), 'access-'))
    h.requests = []
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    rmSync(h.dir, { recursive: true })
    vi.restoreAllMocks()
  })

  it('checks a key with Anthropic alone, and keeps it where only this user can read it', async () => {
    h.respond = () => Response.json({ data: [], has_more: false, first_id: null, last_id: null })
    expect(await saveAccess(`  ${KEY}\n`)).toEqual({ ok: true, data: { kind: 'key' } })
    expect(h.requests.map((r) => new URL(r.url).origin)).toEqual(['https://api.anthropic.com'])
    expect(h.requests[0].headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(savedAccess()).toEqual({ kind: 'key', value: KEY })
    expect(statSync(keyFile()).mode & 0o777).toBe(0o600)
  })

  it('checks a code with the server', async () => {
    h.respond = () => Response.json({ ok: true, data: { name: 'Sam' } })
    expect(await saveAccess(CODE.toUpperCase())).toEqual({ ok: true, data: { kind: 'code', name: 'Sam' } })
    expect(h.requests.map((r) => r.url)).toEqual([`${SERVER_URL}/v1/access`])
    expect(savedAccess()).toEqual({ kind: 'code', value: CODE })
    expect(statSync(codeFile()).mode & 0o777).toBe(0o600)
  })

  it('keeps only the latest of the two', async () => {
    writeFileSync(codeFile(), CODE)
    h.respond = () => Response.json({ data: [], has_more: false })
    await saveAccess(KEY)
    expect(existsSync(codeFile())).toBe(false)
    h.respond = () => Response.json({ ok: true, data: { name: 'Sam' } })
    await saveAccess(CODE)
    expect(existsSync(keyFile())).toBe(false)
  })

  it('keeps what was there when the new one is turned down', async () => {
    writeFileSync(codeFile(), CODE)
    h.respond = () => anthropicError(401, 'authentication_error', 'invalid x-api-key')
    expect(await saveAccess(KEY)).toMatchObject({ ok: false, error: { message: 'Anthropic rejected the API key.' } })
    expect(readFileSync(codeFile(), 'utf8')).toBe(CODE)
    expect(existsSync(keyFile())).toBe(false)
  })

  it('sends nothing anywhere for text that is neither', async () => {
    for (const text of ['', 'hello', 'sk-ant-with a space', `x${KEY}`, null]) {
      expect(await saveAccess(text)).toMatchObject({ ok: false, error: { code: 'no_access' } })
    }
    expect(h.requests).toEqual([])
  })

  it('asks for access when there is none', async () => {
    expect(savedAccess()).toBeNull()
    expect(await extend()).toMatchObject({ ok: false, error: { code: 'no_access' } })
    expect(h.requests).toEqual([])
  })

  it('runs routes on the server with a code', async () => {
    writeFileSync(codeFile(), CODE)
    h.respond = () => Response.json({ ok: true, data: 'done' })
    expect(await extend()).toEqual({ ok: true, data: 'done' })
    expect(h.requests.map((r) => r.url)).toEqual([`${SERVER_URL}/v1/ai/extendCard`])
    expect(h.requests[0].headers.get('authorization')).toBe(`Bearer ${CODE}`)
  })

  it('runs routes against Anthropic with a key, and asks again once it stops working', async () => {
    writeFileSync(keyFile(), KEY)
    h.respond = () => anthropicError(401, 'authentication_error', 'invalid x-api-key')
    expect(await extend()).toMatchObject({ ok: false, error: { code: 'no_access', message: 'Anthropic rejected the API key.' } })
    h.respond = () => anthropicError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.')
    expect(await extend()).toMatchObject({ ok: false, error: { code: 'upstream', message: "The API key's Anthropic account is out of credit." } })
    expect(new Set(h.requests.map((r) => new URL(r.url).origin))).toEqual(new Set(['https://api.anthropic.com']))
  })
})
