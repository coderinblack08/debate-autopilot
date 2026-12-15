/** File and dialog helpers shared by the main process's IPC handlers. */
import { BrowserWindow, dialog, type OpenDialogOptions, type SaveDialogOptions, type WebContents } from 'electron'
import { promises as fs, renameSync, writeFileSync, type WriteFileOptions } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { fail, ok, type DocResult } from '../shared/document'

/** A file's name without its folder or extension. */
export const nameOf = (path: string) => basename(path, extname(path))

/** An error's message, for joining onto a sentence. */
export const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Temp file beside the target (same volume, so the rename is atomic), hidden in Finder. */
const tmpPath = (path: string) => join(dirname(path), `.${basename(path)}.tmp`)

/** Write a file so it's never seen half-written: to a temp file first, then renamed over. */
export async function writeAtomic(path: string, data: string | Uint8Array, options?: WriteFileOptions) {
  const tmp = tmpPath(path)
  try {
    await fs.writeFile(tmp, data, options)
    await fs.rename(tmp, path)
  } catch (err) {
    await fs.unlink(tmp).catch(() => {})
    throw err
  }
}

export function writeAtomicSync(path: string, data: string) {
  writeFileSync(tmpPath(path), data)
  renameSync(tmpPath(path), path)
}

/** A file's bytes, or the error to show when it can't be read. */
export async function readBytes(path: string): Promise<DocResult<Uint8Array>> {
  try {
    return ok(await fs.readFile(path))
  } catch {
    return fail(`Couldn't open “${basename(path)}”. It may have been moved or deleted.`)
  }
}

/** The native open dialog, attached to the sender's window when there is one. Null if cancelled. */
export async function chooseFile(wc: WebContents, options: OpenDialogOptions): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(wc)
  const opts: OpenDialogOptions = { properties: ['openFile'], ...options }
  const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return canceled ? null : (filePaths[0] ?? null)
}

/** The native save dialog, attached to the sender's window when there is one. Null if cancelled. */
export async function chooseSavePath(wc: WebContents, options: SaveDialogOptions): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(wc)
  const { canceled, filePath } = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  return canceled ? null : filePath || null
}
