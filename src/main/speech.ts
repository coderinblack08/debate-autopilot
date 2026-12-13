/**
 * Speech document upload for backfilling speeches (currently 1NC). The main process owns
 * the native file picker and `.docx` parsing so JSZip never enters the Electron renderer.
 */
import { BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import { promises as fs } from 'node:fs'
import { basename } from 'node:path'
import { parseSpeechDocx } from '../shared/backfill/docx'
import type { BackfillSpeech, ParsedSpeech } from '../shared/backfill/types'
import type { DocResult } from '../shared/document'

const DOCX_FILTERS = [{ name: 'Word Document', extensions: ['docx'] }]

async function pickSpeechDoc(wc: WebContents, speech: BackfillSpeech): Promise<DocResult<ParsedSpeech | null>> {
  const win = BrowserWindow.fromWebContents(wc)
  const options = {
    title: `Backfill ${speech}`,
    buttonLabel: 'Upload',
    filters: DOCX_FILTERS,
    properties: ['openFile' as const]
  }
  const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (canceled || !filePaths[0]) return { ok: true, value: null }

  const path = filePaths[0]
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(path)
  } catch {
    return { ok: false, error: `Couldn't open ${basename(path)}. It may have been moved or deleted.` }
  }
  return parseSpeechDocx(basename(path), bytes)
}

export function registerSpeechHandlers(): void {
  ipcMain.handle('speech:pick-docx', (e, speech: BackfillSpeech) => pickSpeechDoc(e.sender, speech))
}
