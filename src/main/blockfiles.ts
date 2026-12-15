/**
 * Attached CardMirror / Word (`.docx`) blockfiles and speech document export in the main process.
 *
 * File pickers, disk reads, and atomic `.docx` saves live here so the sandboxed renderer
 * never touches the filesystem directly.
 */
import { app, ipcMain, shell, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type {
  BlockfileSummary,
  BlockJumpTarget,
  ExportResult,
  ExportSection,
  ExportSpeechRequest,
  ReadBlockResult
} from '../shared/blockfile'
import { cleanFileName, fail, ok, type DocResult } from '../shared/document'
import {
  buildSpeechDocx,
  findJumpTokenInDocx,
  parseDocxBlockItems,
  parseDocxBlockSummary,
  parseDocxCard
} from '../shared/docx'
import type { CardText, Speech } from '../renderer/src/lib/flows'
import { jumpToSource } from './bridge'
import { getClient, HAIKU_MODEL } from './ai/client'
import { complete } from './ai/complete'
import { formatHatsPrompt, parseHatsResponse } from './ai/formatHat'
import { stripFrontmatter } from './ai/reply'
import { chooseFile, chooseSavePath, messageOf, nameOf, readBytes, writeAtomic } from './files'
import formatHatSkill from './ai/skills/format-hat.md?raw'

const FORMAT_HAT_SYSTEM = stripFrontmatter(formatHatSkill)

async function formatExportHats(sections: ExportSection[], speech: Speech): Promise<(string | undefined)[]> {
  if (sections.length === 0) return []
  try {
    const reply = await complete(getClient(), {
      model: HAIKU_MODEL,
      maxTokens: 1024,
      system: FORMAT_HAT_SYSTEM,
      prompt: formatHatsPrompt(sections, speech)
    })
    return parseHatsResponse(reply, sections.length) ?? []
  } catch (err) {
    console.warn('[export:hat] falling back to flow names:', messageOf(err))
    return []
  }
}

const DOCX_FILTERS = [{ name: 'Word or CardMirror Document', extensions: ['docx'] }]

/** Read and parse a `.docx` from disk, turning any failure into a message to show. */
async function withDocx<T>(path: string, parse: (bytes: Uint8Array, fileName: string) => Promise<DocResult<T>>) {
  const bytes = await readBytes(path)
  if (!bytes.ok) return bytes
  try {
    return await parse(bytes.value, basename(path))
  } catch (err) {
    return fail(err instanceof Error ? err.message : `Couldn't parse “${basename(path)}”.`)
  }
}

const readBlockfile = (path: string): Promise<DocResult<BlockfileSummary>> =>
  withDocx(path, async (bytes, fileName) => ok({ path, name: nameOf(path), blocks: await parseDocxBlockSummary(bytes, fileName) }))

async function pickBlockfile(wc: WebContents): Promise<DocResult<BlockfileSummary | null>> {
  let path: string | null
  try {
    path = await chooseFile(wc, { title: 'Attach blockfile', buttonLabel: 'Attach', filters: DOCX_FILTERS })
  } catch (err) {
    return fail(`Couldn't open the file picker: ${messageOf(err)}`)
  }
  return path ? readBlockfile(path) : ok(null)
}

async function exportSpeech(wc: WebContents, req: ExportSpeechRequest): Promise<DocResult<ExportResult | null>> {
  const totalItems = req.sections.reduce((sum, s) => sum + s.items.length, 0)
  if (totalItems === 0) return fail(`There are no ${req.speech} arguments to export.`)

  const cleanName = cleanFileName(req.suggestedName) ?? req.speech
  const firstDir = req.sections.map((s) => s.attachedPath).find((p): p is string => !!p && existsSync(dirname(p)))
  const defaultDir = firstDir ? dirname(firstDir) : app.getPath('documents')
  const filePath = await chooseSavePath(wc, {
    title: `Export ${req.speech}`,
    buttonLabel: 'Export',
    defaultPath: join(defaultDir, `${cleanName}.docx`),
    filters: DOCX_FILTERS
  })
  if (!filePath) return ok(null)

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
      const bytes = await readBytes(path)
      return bytes.ok ? bytes.value : null
    })
  } catch (err) {
    return fail(`Couldn't build the ${req.speech} document: ${messageOf(err)}`)
  }

  try {
    await writeAtomic(outPath, built.bytes)
  } catch (err) {
    return fail(`Couldn't save “${basename(outPath)}”: ${messageOf(err)}`)
  }

  return ok({
    path: outPath,
    name: nameOf(outPath),
    itemCount: built.itemCount,
    missingBlocks: built.missingBlocks
  })
}

async function openBlockfile(path: string, target?: BlockJumpTarget): Promise<DocResult<void>> {
  if (!existsSync(path)) return fail(`Couldn't find “${basename(path)}”. It may have been moved or deleted.`)
  const bytes = target ? await readBytes(path) : null
  if (target && bytes?.ok) {
    try {
      const token = await findJumpTokenInDocx(bytes.value, basename(path), target)
      if (token) {
        const res = await jumpToSource(token)
        if (res.ok) return ok(undefined)
      }
    } catch {
      // Fall through to opening the file directly.
    }
  }
  const err = await shell.openPath(path)
  return err ? fail(`Couldn't open “${basename(path)}”: ${err}`) : ok(undefined)
}

const readBlock = (path: string, blockIndex: number, heading: string): Promise<DocResult<ReadBlockResult>> =>
  withDocx(path, async (bytes, fileName) => {
    const found = await parseDocxBlockItems(bytes, blockIndex, heading, fileName)
    return found ? ok(found) : fail(`Couldn't find “${heading}” in “${fileName}”.`)
  })

const readCard = (path: string, tag: string, cite?: string): Promise<DocResult<CardText | null>> =>
  withDocx(path, async (bytes) => ok(await parseDocxCard(bytes, tag, cite)))

export function registerBlockfileHandlers() {
  ipcMain.handle('blockfile:pick', (e) => pickBlockfile(e.sender))
  ipcMain.handle('blockfile:read', (_e, path: string) => readBlockfile(path))
  ipcMain.handle('blockfile:read-block', (_e, path: string, blockIndex: number, heading: string) =>
    readBlock(path, blockIndex, heading)
  )
  ipcMain.handle('blockfile:read-card', (_e, path: string, tag: string, cite?: string) => readCard(path, tag, cite))
  ipcMain.handle('blockfile:export', (e, req: ExportSpeechRequest) => exportSpeech(e.sender, req))
  ipcMain.handle('blockfile:open', (_e, path: string, target?: BlockJumpTarget) => openBlockfile(path, target))
}
