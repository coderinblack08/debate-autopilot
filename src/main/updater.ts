/**
 * Keeping released copies current. The app checks the public releases repository when it
 * opens and every few hours after, downloads a newer version in the background, and only then
 * shows an Update button. Nothing restarts until that button is pressed: it could be mid-round.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, promises as fs, readFileSync, writeFileSync } from 'node:fs'
import { app, BrowserWindow, ipcMain, net, shell } from 'electron'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fail, ok, type DocResult } from '../shared/document'
import { MANIFEST_URL, RELEASES_REPO, RELEASES_URL } from '../shared/release'
import { isNewer, parseManifest, type UpdateCheck, type UpdateFile, type UpdateState } from '../shared/update'
import { messageOf } from './files'
import { bundleOf, canSwap, swapAfterQuit } from './swapApp'

const run = promisify(execFile)

const CHECK_EVERY_MS = 4 * 60 * 60_000
const CHECK_TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000

const updatesDir = () => join(app.getPath('userData'), 'updates')
/** The version last installed from here. Still running an older one means the swap failed. */
const attemptPath = () => join(updatesDir(), 'attempted')

let state: UpdateState = { kind: 'idle' }
/** The downloaded app, while `state` is ready. */
let nextApp: string | null = null

function setState(next: UpdateState) {
  state = next
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('update:state', state)
}

/** Look for a newer version and, if there is one, start getting it. Answers before the download finishes. */
async function check(): Promise<UpdateCheck> {
  const current = app.getVersion()
  // A development build has nothing to update to.
  if (!app.isPackaged) return { ok: false, error: 'Updates only work in the released app.' }
  if (state.kind === 'downloading') return { ok: true, current, state }
  try {
    const response = await net.fetch(MANIFEST_URL, { cache: 'no-store', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const manifest = parseManifest(await response.json())
    if (!manifest) throw new Error('unreadable manifest')

    const { version } = manifest
    const pending = state.kind === 'idle' ? current : state.version
    if (!isNewer(version, pending)) return { ok: true, current, state }

    const file = manifest.files[process.arch]
    const bundle = bundleOf(app.getPath('exe'))
    if (!file || !bundle || !canSwap(bundle) || failedBefore(version)) {
      setState({ kind: 'manual', version })
    } else {
      setState({ kind: 'downloading', version })
      void download(version, file)
    }
    return { ok: true, current, state }
  } catch (error) {
    console.warn('[update] check failed:', messageOf(error))
    return { ok: false, error: "Couldn't check for updates. Check your connection." }
  }
}

function failedBefore(version: string): boolean {
  try {
    return readFileSync(attemptPath(), 'utf8') === version
  } catch {
    return false
  }
}

/** The unzipped app in `dir`. Throws unless it's whole: every file has to match the app's own seal. */
async function verifiedApp(dir: string): Promise<string> {
  const name = (await fs.readdir(dir)).find((f) => f.endsWith('.app'))
  if (!name) throw new Error('no app in the download')
  const path = join(dir, name)
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path])
  return path
}

async function download(version: string, file: UpdateFile): Promise<void> {
  try {
    const dir = join(updatesDir(), version)
    // Downloaded before, but the app was quit without pressing Update.
    nextApp = await verifiedApp(dir).catch(() => null)
    if (nextApp) return setState({ kind: 'ready', version })

    await fs.rm(updatesDir(), { recursive: true, force: true })
    await fs.mkdir(dir, { recursive: true })

    // By tag rather than "latest", so a release published meanwhile can't mismatch the manifest.
    const url = `https://github.com/${RELEASES_REPO}/releases/download/v${version}/${file.name}`
    const response = await net.fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length !== file.size || createHash('sha512').update(bytes).digest('hex') !== file.sha512) {
      throw new Error("the download doesn't match its checksum")
    }

    const zip = join(dir, file.name)
    await fs.writeFile(zip, bytes)
    await run('/usr/bin/ditto', ['-xk', zip, dir])
    await fs.rm(zip)
    nextApp = await verifiedApp(dir)
    setState({ kind: 'ready', version })
  } catch (error) {
    // Quietly: the next check tries again.
    console.error('[update] download failed:', error)
    setState({ kind: 'idle' })
  }
}

/** Restart into the downloaded version, or open the download page if this copy can't replace itself. */
async function install(): Promise<DocResult<void>> {
  if (state.kind === 'manual') {
    await shell.openExternal(RELEASES_URL)
    return ok(undefined)
  }
  const bundle = bundleOf(app.getPath('exe'))
  if (state.kind !== 'ready' || !nextApp || !bundle) return fail('There is no update ready to install.')
  if (!existsSync(nextApp) || !canSwap(bundle)) {
    setState({ kind: 'manual', version: state.version })
    return fail("Debate Autopilot can't replace itself here. Press Update again to download the new version.")
  }
  writeFileSync(attemptPath(), state.version)
  swapAfterQuit(bundle, nextApp)
  // Closes the windows first, which saves the open flow (see documents.ts).
  app.quit()
  return ok(undefined)
}

export function startUpdater(): void {
  ipcMain.handle('update:get', () => state)
  ipcMain.handle('update:check', () => check())
  ipcMain.handle('update:install', () => install())
  if (!app.isPackaged) return
  void check()
  setInterval(() => void check(), CHECK_EVERY_MS)
}
