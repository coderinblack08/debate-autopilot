import { cleanFileName } from '../../../shared/document'
import type { GridZoom } from '../../../shared/view'
import { browserDocs } from './browserDocs'

/** Pick a real file from disk in the browser preview. */
function pickBrowserFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept, hidden: true })
    const done = (file: File | null) => {
      input.remove()
      resolve(file)
    }
    input.onchange = () => done(input.files?.[0] ?? null)
    input.oncancel = () => done(null)
    document.body.append(input)
    input.click()
  })
}

function browserBlockfiles(): Window['api']['blockfile'] {
  // Keep picked .docx bytes in memory for the session so attach + export work end-to-end in dev:web.
  const cache = new Map<string, Uint8Array>()
  const nameOf = (fileName: string) => fileName.replace(/\.docx$/i, '')

  return {
    async pick() {
      const file = await pickBrowserFile('.docx')
      if (!file) return { ok: true, value: null }
      const bytes = new Uint8Array(await file.arrayBuffer())
      try {
        const { parseDocxBlockSummary } = await import('../../../shared/docx')
        const blocks = await parseDocxBlockSummary(bytes)
        const path = `/browser-blockfiles/${file.name}`
        cache.set(path, bytes)
        return { ok: true, value: { path, name: nameOf(file.name), blocks } }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : `Couldn't read ${file.name}.` }
      }
    },
    async read(path) {
      const bytes = cache.get(path)
      if (!bytes) {
        return { ok: false, error: 'Re-attach the .docx file in the browser preview (files are not kept across reloads).' }
      }
      try {
        const { parseDocxBlockSummary } = await import('../../../shared/docx')
        const fileName = path.split('/').pop() ?? path
        const blocks = await parseDocxBlockSummary(bytes, fileName)
        return { ok: true, value: { path, name: nameOf(fileName), blocks } }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : `Couldn't read ${path}.` }
      }
    },
    async readBlock(path, blockIndex, heading) {
      const bytes = cache.get(path)
      if (!bytes) {
        return { ok: false, error: 'Re-attach the .docx file in the browser preview (files are not kept across reloads).' }
      }
      try {
        const { parseDocxBlockItems } = await import('../../../shared/docx')
        const fileName = path.split('/').pop() ?? path
        const found = await parseDocxBlockItems(bytes, blockIndex, heading, fileName)
        if (!found) return { ok: false, error: `Couldn't find "${heading}" in ${fileName}.` }
        return { ok: true, value: found }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : `Couldn't read ${path}.` }
      }
    },
    async exportSpeech(req) {
      const totalItems = req.sections.reduce((sum, s) => sum + s.items.length, 0)
      if (totalItems === 0) return { ok: false, error: `There are no ${req.speech} arguments to export.` }
      try {
        const { buildSpeechDocx } = await import('../../../shared/docx')
        const built = await buildSpeechDocx(req, async (p) => cache.get(p) ?? null)
        const clean = cleanFileName(req.suggestedName) ?? req.speech
        const filename = `${clean}.docx`
        const blob = new Blob([built.bytes.buffer as ArrayBuffer], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        })
        const url = URL.createObjectURL(blob)
        const a = Object.assign(document.createElement('a'), { href: url, download: filename })
        document.body.append(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        return {
          ok: true,
          value: { path: filename, name: clean, itemCount: built.itemCount, missingBlocks: built.missingBlocks }
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : `Couldn't export ${req.speech}.` }
      }
    },
    async open() {
      return { ok: false, error: 'Opening attached files is only available in the Electron app.' }
    }
  }
}

/**
 * A stand-in for the preload's `window.api` when the renderer runs in a plain browser tab
 * (`pnpm dev:web`), so agents can check UI changes in a browser instead of driving the
 * Electron window. Only what the browser can do itself is real: clipboard goes through
 * `navigator.clipboard` (falling back to an in-page buffer when the page lacks permission),
 * and the grid zoom shortcuts are read from the keyboard since there's no native menu.
 * Claude calls and the CardMirror bridge live in the main process, so they report that
 * they're unavailable here. Flow files are kept in localStorage (see browserDocs).
 */
export function installBrowserApi(): void {
  if (window.api) return

  // The system clipboard refuses writes from an unfocused tab and reads without a user
  // gesture, which happens constantly in an automated preview. So keep the last copy here,
  // and only trust the system clipboard when that copy actually reached it.
  let buffer = ''
  let synced = false

  window.api = {
    async readClipboard() {
      if (!synced) return buffer
      try {
        return await navigator.clipboard.readText()
      } catch {
        return buffer
      }
    },
    async writeClipboard(text) {
      buffer = text
      try {
        await navigator.clipboard.writeText(text)
        synced = true
      } catch {
        synced = false
      }
    },
    async ai() {
      return {
        ok: false,
        error: { code: 'not_configured', message: 'Claude runs in the Electron app; it is unavailable in the browser preview.' }
      }
    },
    onBridgeRequest() {
      return () => {}
    },
    async jumpToSource() {
      return { ok: false, error: 'CardMirror is only reachable from the Electron app.' }
    },
    blockfile: browserBlockfiles(),
    async pickSpeechDoc() {
      const file = await new Promise<File | null>((resolve) => {
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.docx', hidden: true })
        const done = (f: File | null) => {
          input.remove()
          resolve(f)
        }
        input.onchange = () => done(input.files?.[0] ?? null)
        input.oncancel = () => done(null)
        document.body.append(input)
        input.click()
      })
      if (!file) return { ok: true, value: null }
      const { parseSpeechDocx } = await import('../../../shared/backfill/docx')
      return parseSpeechDocx(file.name, new Uint8Array(await file.arrayBuffer()))
    },
    onZoom(handler) {
      // Mirrors the View menu accelerators in src/main/index.ts (⌘= / ⌘+ / ⌘− / ⌘0).
      const keys: Record<string, GridZoom> = { '=': 'in', '+': 'in', '-': 'out', '0': 'reset' }
      const listener = (e: KeyboardEvent) => {
        const dir = keys[e.key]
        if (!dir || !(e.metaKey || e.ctrlKey) || e.altKey) return
        e.preventDefault()
        handler(dir)
      }
      window.addEventListener('keydown', listener)
      return () => window.removeEventListener('keydown', listener)
    },
    doc: browserDocs()
  }
}
