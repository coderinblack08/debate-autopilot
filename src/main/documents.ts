/**
 * Flow files on disk. The main process owns file identity (which path the window's document
 * lives at) and all I/O; the renderer owns the content and pushes every change here, and we
 * write it out shortly after, atomically. Recent files live in userData/recents.json.
 */
import { app, BrowserWindow, dialog, ipcMain, shell, type WebContents } from 'electron'
import { existsSync, promises as fs, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, sep } from 'node:path'
import {
  addRecent,
  cleanFileName,
  emptyDocument,
  FLOW_EXTENSION,
  parseDocument,
  serializeDocument,
  type DocResult,
  type FlowDocument,
  type OpenDocument,
  type RecentDocument
} from '../shared/document'
import { IMPORT_EXTENSIONS, importedName, importFlowFile, isImportable } from '../shared/import'

const SAVE_DELAY_MS = 300
const FILTERS = [{ name: 'Flow', extensions: [FLOW_EXTENSION] }]

/** Where new flows go. Dev worktrees keep theirs inside their own profile, away from the user's. */
function flowsDir(): string {
  const devWorktree = !app.isPackaged && basename(app.getAppPath()) !== 'debate-autopilot'
  return devWorktree ? join(app.getPath('userData'), 'Flows') : join(app.getPath('documents'), 'Debate Autopilot')
}

const nameOf = (path: string) => basename(path, extname(path))
const ok = <T>(value: T): DocResult<T> => ({ ok: true, value })
const fail = (error: string): DocResult<never> => ({ ok: false, error })

// --- the open document, per window ------------------------------------------

interface Open {
  path: string
  /** Serialized content not yet on disk. */
  pending: string | null
  timer: ReturnType<typeof setTimeout> | null
}

const open = new Map<number, Open>()

/** Temp file beside the target (same volume, so the rename is atomic), hidden in Finder. */
const tmpPath = (path: string) => join(dirname(path), `.${basename(path)}.tmp`)

function writeAtomicSync(path: string, text: string) {
  writeFileSync(tmpPath(path), text)
  renameSync(tmpPath(path), path)
}

async function writeAtomic(path: string, text: string) {
  await fs.writeFile(tmpPath(path), text)
  await fs.rename(tmpPath(path), path)
}

/**
 * Write anything pending now. Sync on purpose: a flow is a few KB, and a sync write can't
 * interleave with another one, so the file on disk is always the latest content. It also
 * makes this safe to call from before-quit and window close.
 */
function flush(o: Open | undefined) {
  if (!o) return
  if (o.timer) clearTimeout(o.timer)
  o.timer = null
  if (o.pending === null) return
  try {
    writeAtomicSync(o.path, o.pending)
    o.pending = null
  } catch (err) {
    // Stays pending, so the next change or quit retries.
    console.error('[documents] save failed', o.path, err)
  }
}

function update(id: number, doc: FlowDocument) {
  const o = open.get(id)
  if (!o) return
  o.pending = serializeDocument(doc)
  if (o.timer) clearTimeout(o.timer)
  o.timer = setTimeout(() => flush(o), SAVE_DELAY_MS)
}

function setOpen(wc: WebContents, path: string) {
  flush(open.get(wc.id))
  open.set(wc.id, { path, pending: null, timer: null })
  BrowserWindow.fromWebContents(wc)?.setRepresentedFilename(path)
  app.addRecentDocument(path)
}

function close(wc: WebContents) {
  flush(open.get(wc.id))
  open.delete(wc.id)
  BrowserWindow.fromWebContents(wc)?.setRepresentedFilename('')
}

// --- recents ------------------------------------------------------------------

const recentsPath = () => join(app.getPath('userData'), 'recents.json')

async function readRecents(): Promise<RecentDocument[]> {
  try {
    const list: unknown = JSON.parse(await fs.readFile(recentsPath(), 'utf8'))
    if (!Array.isArray(list)) return []
    return list.filter(
      (r): r is RecentDocument => typeof r?.path === 'string' && typeof r?.openedAt === 'number'
    )
  } catch {
    return []
  }
}

async function writeRecents(list: RecentDocument[]) {
  await fs.mkdir(dirname(recentsPath()), { recursive: true })
  await writeAtomic(recentsPath(), JSON.stringify(list, null, 2))
}

// Serialize read-modify-write of recents.json so concurrent opens don't drop entries.
let recentsQueue: Promise<unknown> = Promise.resolve()
function editRecents(fn: (list: RecentDocument[]) => RecentDocument[]): Promise<RecentDocument[]> {
  const next = recentsQueue.then(async () => {
    const list = fn(await readRecents())
    await writeRecents(list)
    return list
  })
  recentsQueue = next.catch(() => {})
  return next
}

const touchRecent = (path: string) =>
  editRecents((list) => addRecent(list, { path, name: nameOf(path), openedAt: Date.now() }))

/** Recent files that still exist, with names refreshed from disk and a folder for display. */
async function listRecents(): Promise<RecentDocument[]> {
  const list = await readRecents()
  const home = homedir()
  return list
    .filter((r) => existsSync(r.path))
    .map(({ path, openedAt }) => {
      const dir = dirname(path)
      // Files in the default folder don't need saying where they are.
      const folder =
        dir === flowsDir() ? undefined : dir === home || dir.startsWith(home + sep) ? '~' + dir.slice(home.length) : dir
      return { path, openedAt, name: nameOf(path), folder }
    })
}

// --- operations ---------------------------------------------------------------

/** `Untitled.flow`, `Untitled 2.flow`, … in `dir`, whichever is free first. */
function freePath(dir: string, name: string): string {
  for (let n = 1; ; n++) {
    const path = join(dir, `${n === 1 ? name : `${name} ${n}`}.${FLOW_EXTENSION}`)
    if (!existsSync(path)) return path
  }
}

async function readDocument(path: string): Promise<DocResult<OpenDocument>> {
  let text: string
  try {
    text = await fs.readFile(path, 'utf8')
  } catch {
    return fail(`Couldn't open ${basename(path)}. It may have been moved or deleted.`)
  }
  const parsed = parseDocument(text)
  return parsed.ok ? ok({ path, name: nameOf(path), doc: parsed.value }) : parsed
}

async function create(wc: WebContents, doc: FlowDocument, name = 'Untitled'): Promise<DocResult<OpenDocument>> {
  try {
    const dir = flowsDir()
    await fs.mkdir(dir, { recursive: true })
    const path = freePath(dir, name)
    await writeAtomic(path, serializeDocument(doc))
    setOpen(wc, path)
    await touchRecent(path)
    return ok({ path, name: nameOf(path), doc })
  } catch (err) {
    return fail(`Couldn't create the flow: ${(err as Error).message}`)
  }
}

async function openPath(wc: WebContents, path: string): Promise<DocResult<OpenDocument>> {
  // An ebb file or spreadsheet dropped on the dock or opened from Finder gets imported.
  if (extname(path).toLowerCase() !== `.${FLOW_EXTENSION}` && isImportable(path)) return importPath(wc, path)
  const result = await readDocument(path)
  if (!result.ok) return result
  setOpen(wc, path)
  await touchRecent(path)
  return result
}

async function rename(wc: WebContents, name: string): Promise<DocResult<{ path: string; name: string }>> {
  const o = open.get(wc.id)
  if (!o) return fail('No flow is open.')
  const clean = cleanFileName(name)
  if (!clean) return fail("That name can't be used for a file.")
  const path = join(dirname(o.path), `${clean}.${FLOW_EXTENSION}`)
  if (path === o.path) return ok({ path, name: clean })
  // Allow a case-only change (APFS is case-insensitive, so the new path "exists").
  if (existsSync(path) && path.toLowerCase() !== o.path.toLowerCase()) {
    return fail(`There's already a flow named “${clean}” in that folder.`)
  }
  try {
    flush(o)
    await fs.rename(o.path, path)
  } catch (err) {
    return fail(`Couldn't rename the flow: ${(err as Error).message}`)
  }
  const old = o.path
  o.path = path
  BrowserWindow.fromWebContents(wc)?.setRepresentedFilename(path)
  app.addRecentDocument(path)
  await editRecents((list) =>
    addRecent(
      list.filter((r) => r.path !== old),
      { path, name: clean, openedAt: Date.now() }
    )
  )
  return ok({ path, name: clean })
}

async function saveAs(wc: WebContents, doc: FlowDocument): Promise<DocResult<{ path: string; name: string } | null>> {
  const o = open.get(wc.id)
  const win = BrowserWindow.fromWebContents(wc)
  const options = {
    defaultPath: o?.path ?? join(flowsDir(), `Untitled.${FLOW_EXTENSION}`),
    filters: FILTERS
  }
  const { canceled, filePath } = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (canceled || !filePath) return ok(null)
  const path = extname(filePath) ? filePath : `${filePath}.${FLOW_EXTENSION}`
  try {
    await writeAtomic(path, serializeDocument(doc))
  } catch (err) {
    return fail(`Couldn't save the flow: ${(err as Error).message}`)
  }
  setOpen(wc, path)
  await touchRecent(path)
  return ok({ path, name: nameOf(path) })
}

async function openDialog(wc: WebContents): Promise<DocResult<OpenDocument | null>> {
  const win = BrowserWindow.fromWebContents(wc)
  const options = {
    defaultPath: existsSync(flowsDir()) ? flowsDir() : undefined,
    filters: FILTERS,
    properties: ['openFile' as const]
  }
  const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (canceled || !filePaths[0]) return ok(null)
  return openPath(wc, filePaths[0])
}

/**
 * Convert an ebb flow or a spreadsheet into a new `.flow` file in the default folder, named
 * after the original, and open it. The original is only read, never changed.
 */
async function importPath(wc: WebContents, path: string): Promise<DocResult<OpenDocument>> {
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(path)
  } catch {
    return fail(`Couldn't open ${basename(path)}. It may have been moved or deleted.`)
  }
  const converted = importFlowFile(basename(path), bytes)
  if (!converted.ok) return converted
  return create(wc, converted.value, cleanFileName(importedName(path)) ?? 'Imported flow')
}

async function importDialog(wc: WebContents): Promise<DocResult<OpenDocument | null>> {
  const win = BrowserWindow.fromWebContents(wc)
  const options = {
    title: 'Import a flow',
    buttonLabel: 'Import',
    filters: [{ name: 'ebb or Excel flows', extensions: IMPORT_EXTENSIONS }],
    properties: ['openFile' as const]
  }
  const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (canceled || !filePaths[0]) return ok(null)
  return importPath(wc, filePaths[0])
}

// --- wiring -------------------------------------------------------------------

/** Files handed to the app by the OS (Finder, the dock, Open Recent) before a window could take them. */
const queued: string[] = []

/** Hand an OS-opened file to the window, which decides whether to switch to it. */
function requestOpen(path: string) {
  const win = BrowserWindow.getAllWindows()[0]
  if (win && !win.webContents.isLoading()) win.webContents.send('doc:open-request', path)
  else queued.push(path)
}

// Register before ready: macOS sends launch-time files early.
app.on('open-file', (e, path) => {
  e.preventDefault()
  requestOpen(path)
})

export function registerDocumentHandlers() {
  ipcMain.handle('doc:new', (e) => create(e.sender, emptyDocument()))
  ipcMain.handle('doc:import', (e, doc: FlowDocument, name: string) => create(e.sender, doc, name))
  ipcMain.handle('doc:open', (e) => openDialog(e.sender))
  ipcMain.handle('doc:import-dialog', (e) => importDialog(e.sender))
  ipcMain.handle('doc:open-path', (e, path: string) => openPath(e.sender, path))
  ipcMain.handle('doc:rename', (e, name: string) => rename(e.sender, name))
  ipcMain.handle('doc:save-as', (e, doc: FlowDocument) => saveAs(e.sender, doc))
  ipcMain.handle('doc:close', (e) => close(e.sender))
  ipcMain.handle('doc:reveal', (e) => {
    const o = open.get(e.sender.id)
    if (o) shell.showItemInFolder(o.path)
  })
  ipcMain.on('doc:update', (e, doc: FlowDocument) => update(e.sender.id, doc))
  ipcMain.handle('doc:take-queued', () => queued.splice(0))

  ipcMain.handle('recents:list', () => listRecents())
  ipcMain.handle('recents:remove', async (_e, path: string) => {
    await editRecents((list) => list.filter((r) => r.path !== path))
  })

  app.on('browser-window-created', (_e, win) => {
    const id = win.webContents.id
    win.on('close', () => flush(open.get(id)))
    win.on('closed', () => open.delete(id))
  })
  app.on('before-quit', () => {
    for (const o of open.values()) flush(o)
  })
}
