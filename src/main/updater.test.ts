import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateCheck, UpdateState } from '../shared/update'

// Enough of Electron to run the updater against a pretend release, without a window.
const h = vi.hoisted(() => ({
  dir: '',
  invoke: {} as Record<string, () => unknown>,
  fetch: (_url: string): Response => new Response(null, { status: 404 }),
  fetched: [] as string[],
  opened: [] as string[],
  quit: 0,
  swaps: [] as string[][]
}))
vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: () => '0.1.0',
    getPath: (name: string) => (name === 'exe' ? join(h.dir, 'Apps/Debate Autopilot.app/Contents/MacOS/Debate Autopilot') : h.dir),
    quit: () => h.quit++
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (channel: string, fn: () => unknown) => (h.invoke[channel] = fn) },
  net: {
    fetch: async (url: string) => {
      h.fetched.push(url)
      return h.fetch(url)
    }
  },
  shell: { openExternal: async (url: string) => void h.opened.push(url) }
}))
vi.mock('./swapApp', async (original) => ({
  ...(await original<typeof import('./swapApp')>()),
  swapAfterQuit: (...args: string[]) => h.swaps.push(args)
}))

/** A tiny real app, sealed the way released ones are, zipped. */
function makeRelease(version: string): Buffer {
  const src = join(h.dir, 'src')
  const app = join(src, 'Debate Autopilot.app')
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
  writeFileSync(
    join(app, 'Contents/Info.plist'),
    `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Debate Autopilot</string><key>CFBundleIdentifier</key><string>test</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`
  )
  writeFileSync(join(app, 'Contents/MacOS/Debate Autopilot'), '#!/bin/sh\n')
  chmodSync(join(app, 'Contents/MacOS/Debate Autopilot'), 0o755)
  execFileSync('/usr/bin/codesign', ['--sign', '-', '--force', app], { stdio: 'ignore' })
  const zip = join(h.dir, 'app.zip')
  execFileSync('/usr/bin/ditto', ['-ck', '--keepParent', app, zip])
  rmSync(src, { recursive: true })
  return readFileSync(zip)
}

/** Serve `zip` as the latest release. */
function publish(version: string, zip: Buffer, sha512 = createHash('sha512').update(zip).digest('hex')) {
  const name = `Debate-Autopilot-${version}-${process.arch}.zip`
  h.fetch = (url) => {
    if (url.endsWith('/releases/latest/download/latest.json')) {
      return Response.json({ version, files: { [process.arch]: { name, sha512, size: zip.length } } })
    }
    return url.endsWith(`/releases/download/v${version}/${name}`) ? new Response(new Uint8Array(zip)) : new Response(null, { status: 404 })
  }
}

const check = () => h.invoke['update:check']!() as Promise<UpdateCheck>
const state = () => h.invoke['update:get']!() as UpdateState
const install = () => h.invoke['update:install']!()
const installed = () => join(h.dir, 'Apps/Debate Autopilot.app')

/** Start the updater as a fresh launch of the app would. */
async function launch() {
  vi.resetModules()
  h.fetched = []
  const { startUpdater } = await import('./updater')
  startUpdater()
}

// The updater unzips with ditto and checks seals with codesign, which only macOS has.
describe.runIf(process.platform === 'darwin')('updater', () => {
  beforeEach(() => {
    h.dir = mkdtempSync(join(tmpdir(), 'update-'))
    Object.assign(h, { opened: [], quit: 0, swaps: [], fetch: () => new Response(null, { status: 404 }) })
    mkdirSync(join(installed(), 'Contents/MacOS'), { recursive: true })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('downloads a newer version on launch, and swaps it in only when asked', async () => {
    publish('0.2.0', makeRelease('0.2.0'))
    await launch()
    await vi.waitFor(() => expect(state()).toEqual({ kind: 'ready', version: '0.2.0' }), 5000)
    expect(h.quit).toBe(0)

    await expect(install()).resolves.toEqual({ ok: true, value: undefined })
    const next = join(h.dir, 'updates/0.2.0/Debate Autopilot.app')
    expect(h.swaps).toEqual([[installed(), next]])
    expect(existsSync(next)).toBe(true)
    expect(h.quit).toBe(1)
  })

  it("doesn't download again when the app was quit without updating", async () => {
    publish('0.2.0', makeRelease('0.2.0'))
    await launch()
    await vi.waitFor(() => expect(state().kind).toBe('ready'), 5000)
    await launch()
    await vi.waitFor(() => expect(state().kind).toBe('ready'), 5000)
    expect(h.fetched.filter((url) => url.endsWith('.zip'))).toEqual([])
  })

  it('sends people to the download page after a swap that did not take', async () => {
    publish('0.2.0', makeRelease('0.2.0'))
    await launch()
    await vi.waitFor(() => expect(state().kind).toBe('ready'), 5000)
    await install()
    // Relaunched, still 0.1.0.
    await launch()
    await vi.waitFor(() => expect(state()).toEqual({ kind: 'manual', version: '0.2.0' }), 5000)
    await install()
    expect(h.opened).toEqual(['https://github.com/coderinblack08/debate-autopilot-releases/releases/latest'])
    expect(h.quit).toBe(1)
  })

  it('throws away a download that does not match its checksum', async () => {
    publish('0.2.0', makeRelease('0.2.0'), 'b'.repeat(128))
    await launch()
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled(), 5000)
    expect(state()).toEqual({ kind: 'idle' })
    expect(await install()).toMatchObject({ ok: false })
    expect(h.quit).toBe(0)
  })

  it('stays put on the same or an older version, and says so when offline', async () => {
    publish('0.1.0', Buffer.from('zip'))
    await launch()
    expect(await check()).toEqual({ ok: true, current: '0.1.0', state: { kind: 'idle' } })
    h.fetch = () => {
      throw new Error('net::ERR_INTERNET_DISCONNECTED')
    }
    expect(await check()).toMatchObject({ ok: false })
  })
})
