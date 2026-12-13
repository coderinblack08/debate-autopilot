/**
 * Attached CardMirror / Word (`.docx`) blockfiles and speech document export in the main process.
 *
 * File pickers, disk reads, and atomic `.docx` saves live here so the sandboxed renderer
 * never touches the filesystem directly.
 */
import { app, BrowserWindow, dialog, ipcMain, shell, type WebContents } from 'electron'
import { existsSync, promises as fs } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type {
  BlockfileSummary,
  BlockJumpTarget,
  ExportResult,
  ExportSection,
  ExportSpeechRequest,
  ReadBlockResult
} from '../shared/blockfile'
import { cleanFileName, type DocResult } from '../shared/document'
import { buildSpeechDocx, findJumpTokenInDocx, parseDocxBlockItems, parseDocxBlockSummary } from '../shared/docx'
import type { Speech } from '../renderer/src/lib/flows'
import { jumpToSource } from './bridge'
import { getClient, HAIKU_MODEL } from './ai/client'
import { stripFrontmatter } from './ai/extendCard'
import { formatHatsPrompt, parseHatsResponse } from './ai/formatHat'
import formatHatSkill from './ai/skills/format-hat.md?raw'

const FORMAT_HAT_SYSTEM = stripFrontmatter(formatHatSkill)

async function formatExportHats(sections: ExportSection[], speech: Speech): Promise<(string | undefined)[]> {
  if (sections.length === 0) return []
  try {
    const client = getClient()
    const response = await client.beta.messages.create({
      model: HAIKU_MODEL,
      max_tokens: 1024,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: FORMAT_HAT_SYSTEM,
      messages: [{ role: 'user', content: formatHatsPrompt(sections, speech) }]
    })
    if (response.stop_reason === 'refusal') return []
    const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
    return parseHatsResponse(text, sections.length) ?? []
  } catch (err) {
    console.warn('[export:hat] falling back to flow names:', err instanceof Error ? err.message : err)
    return []
  }
}

const DOCX_FILTERS = [{ name: 'Word or CardMirror Document', extensions: ['docx'] }]

const ok = <T>(value: T): DocResult<T> => ({ ok: true, value })
const fail = (error: string): DocResult<never> => ({ ok: false, error })
const nameOf = (path: string) => basename(path, extname(path))

async function readBlockfile(path: string): Promise<DocResult<BlockfileSummary>> {
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(path)
  } catch {
    return fail(`Couldn't read "${basename(path)}". It may have been moved or deleted.`)
  }
  try {
    const blocks = await parseDocxBlockSummary(bytes, basename(path))
    return ok({ path, name: nameOf(path), blocks })
  } catch (err) {
    return fail(err instanceof Error ? err.message : `Couldn't parse "${basename(path)}".`)
  }
}

async function pickBlockfile(wc: WebContents): Promise<DocResult<BlockfileSummary | null>> {
  const win = BrowserWindow.fromWebContents(wc)
  const options = {
    title: 'Attach blockfile',
    buttonLabel: 'Attach',
    filters: DOCX_FILTERS,
    properties: ['openFile' as const]
  }
  try {
    const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (canceled || !filePaths[0]) return ok(null)
    return readBlockfile(filePaths[0])
  } catch (err) {
    return fail(`Couldn't open the file picker: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function exportSpeech(wc: WebContents, req: ExportSpeechRequest): Promise<DocResult<ExportResult | null>> {
  const totalItems = req.sections.reduce((sum, s) => sum + s.items.length, 0)
  if (totalItems === 0) return fail(`There are no ${req.speech} arguments to export.`)

  const win = BrowserWindow.fromWebContents(wc)
  const cleanName = cleanFileName(req.suggestedName) ?? req.speech
  const firstDir = req.sections.map((s) => s.attachedPath).find((p): p is string => !!p && existsSync(dirname(p)))
  const defaultDir = firstDir ? dirname(firstDir) : app.getPath('documents')
  const options = {
    title: `Export ${req.speech}`,
    buttonLabel: 'Export',
    defaultPath: join(defaultDir, `${cleanName}.docx`),
    filters: DOCX_FILTERS
  }
  const { canceled, filePath } = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (canceled || !filePath) return ok(null)

  const outPath = extname(filePath).toLowerCase() === '.docx' ? filePath : `${filePath}.docx`

  const nonEmpty = req.sections.filter((s) => s.items.length > 0)
  const hats = await formatExportHats(nonEmpty, req.speech)
  let hatIdx = 0
  const enrichedReq: ExportSpeechRequest = {
    ...req,
    sections: req.sections.map((s) => {
      if (s.items.length === 0) return s
      const hat = hats[hatIdx++] ?? s.hat
      return hat ? { ...s, hat } : s
    })
  }

  let built: Awaited<ReturnType<typeof buildSpeechDocx>>
  try {
    built = await buildSpeechDocx(enrichedReq, async (path) => {
      try {
        return await fs.readFile(path)
      } catch {
        return null
      }
    })
  } catch (err) {
    return fail(`Couldn't build the ${req.speech} document: ${err instanceof Error ? err.message : String(err)}`)
  }

  const tmp = join(dirname(outPath), `.${basename(outPath)}.tmp`)
  try {
    await fs.writeFile(tmp, built.bytes)
    await fs.rename(tmp, outPath)
  } catch (err) {
    await fs.unlink(tmp).catch(() => {})
    return fail(`Couldn't save "${basename(outPath)}": ${err instanceof Error ? err.message : String(err)}`)
  }

  return ok({
    path: outPath,
    name: nameOf(outPath),
    itemCount: built.itemCount,
    missingBlocks: built.missingBlocks
  })
}

async function openBlockfile(path: string, target?: BlockJumpTarget): Promise<DocResult<void>> {
  if (!existsSync(path)) return fail(`Couldn't find "${basename(path)}". It may have been moved or deleted.`)
  if (target) {
    try {
      const bytes = await fs.readFile(path)
      const token = await findJumpTokenInDocx(bytes, basename(path), target)
      if (token) {
        const res = await jumpToSource(token)
        if (res.ok) return ok(undefined)
      }
    } catch {
      // Fall through to opening the file directly.
    }
  }
  const err = await shell.openPath(path)
  return err ? fail(`Couldn't open "${basename(path)}": ${err}`) : ok(undefined)
}

async function readBlock(path: string, blockIndex: number, heading: string): Promise<DocResult<ReadBlockResult>> {
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(path)
  } catch {
    return fail(`Couldn't read "${basename(path)}". It may have been moved or deleted.`)
  }
  try {
    const found = await parseDocxBlockItems(bytes, blockIndex, heading, basename(path))
    if (!found) return fail(`Couldn't find "${heading}" in "${basename(path)}".`)
    return ok(found)
  } catch (err) {
    return fail(err instanceof Error ? err.message : `Couldn't parse "${basename(path)}".`)
  }
}

export function registerBlockfileHandlers() {
  ipcMain.handle('blockfile:pick', (e) => pickBlockfile(e.sender))
  ipcMain.handle('blockfile:read', (_e, path: string) => readBlockfile(path))
  ipcMain.handle('blockfile:read-block', (_e, path: string, blockIndex: number, heading: string) =>
    readBlock(path, blockIndex, heading)
  )
  ipcMain.handle('blockfile:export', (e, req: ExportSpeechRequest) => exportSpeech(e.sender, req))
  ipcMain.handle('blockfile:open', (_e, path: string, target?: BlockJumpTarget) => openBlockfile(path, target))
}
