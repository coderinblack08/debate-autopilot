/**
 * Speech document upload for backfilling speeches (currently 1NC). The main process owns
 * the native file picker and `.docx` parsing so JSZip never enters the Electron renderer.
 */
import { ipcMain, type WebContents } from 'electron'
import { basename } from 'node:path'
import { parseSpeechDocx } from '../shared/backfill/docx'
import type { BackfillSpeech, ParsedSpeech } from '../shared/backfill/types'
import { ok, type DocResult } from '../shared/document'
import { chooseFile, readBytes } from './files'

async function pickSpeechDoc(wc: WebContents, speech: BackfillSpeech): Promise<DocResult<ParsedSpeech | null>> {
  const path = await chooseFile(wc, {
    title: `Backfill ${speech}`,
    buttonLabel: 'Upload',
    filters: [{ name: 'Word Document', extensions: ['docx'] }]
  })
  if (!path) return ok(null)
  const bytes = await readBytes(path)
  return bytes.ok ? parseSpeechDocx(basename(path), bytes.value) : bytes
}

export function registerSpeechHandlers(): void {
  ipcMain.handle('speech:pick-docx', (e, speech: BackfillSpeech) => pickSpeechDoc(e.sender, speech))
}
