import { cleanFileName, fail, ok, type DocResult } from '../../../shared/document'
import type { UpdateState } from '../../../shared/update'
import type { GridZoom } from '../../../shared/view'
import { browserDocs } from './browserDocs'
import { pickFile } from './pickFile'

function browserBlockfiles(): Window['api']['blockfile'] {
  // Keep picked .docx bytes in memory for the session so attach + export work end-to-end in dev:web.
  const cache = new Map<string, Uint8Array>()
  const nameOf = (fileName: string) => fileName.replace(/\.docx$/i, '')
  const docx = () => import('../../../shared/docx')

  /** Run `task`, turning a thrown error into a failed result. */
  async function attempt<T>(task: () => Promise<DocResult<T>>, fallback: string): Promise<DocResult<T>> {
    try {
      return await task()
    } catch (err) {
      return fail(err instanceof Error ? err.message : fallback)
    }
  }

  /** Parse a cached file; files picked before a reload are gone. */
  const withCached = <T>(path: string, parse: (bytes: Uint8Array, fileName: string) => Promise<DocResult<T>>) => {
    const bytes = cache.get(path)
    if (!bytes) return Promise.resolve(fail('Re-attach the .docx file in the browser preview (files are not kept across reloads).'))
    return attempt(() => parse(bytes, path.split('/').pop() ?? path), `Couldn't read ${path}.`)
  }

  return {
    async pick() {
      const file = await pickFile('.docx')
      if (!file) return ok(null)
      const bytes = new Uint8Array(await file.arrayBuffer())
      return attempt(async () => {
        const blocks = await (await docx()).parseDocxBlockSummary(bytes)
        const path = `/browser-blockfiles/${file.name}`
        cache.set(path, bytes)
        return ok({ path, name: nameOf(file.name), blocks })
      }, `Couldn't read ${file.name}.`)
    },
    read(path) {
      return withCached(path, async (bytes, fileName) => {
        const blocks = await (await docx()).parseDocxBlockSummary(bytes, fileName)
        return ok({ path, name: nameOf(fileName), blocks })
      })
    },
    readBlock(path, blockIndex, heading) {
      return withCached(path, async (bytes, fileName) => {
        const found = await (await docx()).parseDocxBlockItems(bytes, blockIndex, heading, fileName)
        return found ? ok(found) : fail(`Couldn't find "${heading}" in ${fileName}.`)
      })
    },
    readCard(path, tag, cite) {
      return withCached(path, async (bytes) => ok(await (await docx()).parseDocxCard(bytes, tag, cite)))
    },
    async exportSpeech(req) {
      const totalItems = req.sections.reduce((sum, s) => sum + s.items.length, 0)
      if (totalItems === 0) return fail(`There are no ${req.speech} arguments to export.`)
      return attempt(async () => {
        const built = await (await docx()).buildSpeechDocx(req, async (p) => cache.get(p) ?? null)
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
        return ok({ path: filename, name: clean, itemCount: built.itemCount, missingBlocks: built.missingBlocks })
      }, `Couldn't export ${req.speech}.`)
    },
    async open() {
      return fail('Opening attached files is only available in the Electron app.')
    }
  }
}

/**
 * There's nothing to update in a tab, but `localStorage['dev:update'] = '0.2.0'` before a
 * reload shows the app as it looks with that version ready to install.
 */
function browserUpdates(): Window['api']['update'] {
  const version = localStorage.getItem('dev:update')
  const state: UpdateState = version ? { kind: 'ready', version } : { kind: 'idle' }
  return {
    get: async () => state,
    check: async () => (version ? { ok: true, current: '0.1.0', state } : { ok: false, error: 'Updates only work in the released app.' }),
    install: async () => fail('Updates only work in the released app.'),
    onState: () => () => {}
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
    // `localStorage['dev:access'] = 'none'` before a reload shows what a new user sees at launch.
    async hasAccess() {
      return localStorage.getItem('dev:access') !== 'none'
    },
    async saveAccess() {
      return { ok: false, error: { code: 'offline', message: 'Access codes and API keys only work in the Electron app.' } }
    },
    update: browserUpdates(),
    onBridgeRequest() {
      return () => {}
    },
    async jumpToSource() {
      return { ok: false, error: 'CardMirror is only reachable from the Electron app.' }
    },
    blockfile: browserBlockfiles(),
    async pickSpeechDoc() {
      const file = await pickFile('.docx')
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
