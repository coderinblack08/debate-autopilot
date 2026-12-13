import {
  addRecent,
  cleanFileName,
  emptyDocument,
  parseDocument,
  serializeDocument,
  type FlowDocument,
  type MenuCommand,
  type OpenDocument,
  type RecentDocument
} from '../../../shared/document'

/**
 * `window.api.doc` for the browser preview (`pnpm dev:web`). A tab has no file system, so
 * "files" are entries in localStorage keyed by a made-up path, and the file menu is read
 * from the keyboard. Enough to check the start screen and editor; the real thing is
 * src/main/documents.ts.
 */
const FILES = 'debate-autopilot:browser-files'
const RECENTS = 'debate-autopilot:browser-recents'
const DIR = '/browser'

function load<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') as T
  } catch {
    return fallback
  }
}
const files = () => load<Record<string, string>>(FILES, {})
const recents = () => load<RecentDocument[]>(RECENTS, [])
const save = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))

const nameOf = (path: string) => path.slice(DIR.length + 1).replace(/\.flow$/, '')
const pathFor = (name: string) => `${DIR}/${name}.flow`
const ok = <T>(value: T) => ({ ok: true as const, value })
const fail = (error: string) => ({ ok: false as const, error })

let current: string | null = null

function write(path: string, doc: FlowDocument) {
  save(FILES, { ...files(), [path]: serializeDocument(doc) })
}

function opened(path: string, doc: FlowDocument): OpenDocument {
  current = path
  save(RECENTS, addRecent(recents(), { path, name: nameOf(path), openedAt: Date.now() }))
  return { path, name: nameOf(path), doc }
}

function freeName(base: string) {
  const all = files()
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`
    if (!(pathFor(name) in all)) return name
  }
}

function create(doc: FlowDocument, base = 'Untitled') {
  const path = pathFor(freeName(base))
  write(path, doc)
  return ok(opened(path, doc))
}

function open(path: string) {
  const text = files()[path]
  if (text === undefined) return fail(`Couldn't open ${nameOf(path)}. It may have been deleted.`)
  const parsed = parseDocument(text)
  return parsed.ok ? ok(opened(path, parsed.value)) : parsed
}

/** Pick a real file from disk. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    // Attached (hidden) while it's open, so browsers and test drivers treat it as the page's own picker.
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

export function browserDocs(): Window['api']['doc'] {
  return {
    async create() {
      return create(emptyDocument())
    },
    async import(doc, name) {
      return create(doc, name)
    },
    async openDialog() {
      // Copies the picked .flow file into the browser's store.
      const file = await pickFile('.flow')
      if (!file) return ok(null)
      const parsed = parseDocument(await file.text())
      return parsed.ok ? create(parsed.value, 'Opened flow') : parsed
    },
    async importDialog() {
      // Loaded on demand so the Electron renderer, which imports in the main process, doesn't bundle SheetJS.
      const { IMPORT_EXTENSIONS, importedName, importFlowFile } = await import('../../../shared/import')
      const file = await pickFile(IMPORT_EXTENSIONS.map((ext) => `.${ext}`).join(','))
      if (!file) return ok(null)
      const converted = importFlowFile(file.name, new Uint8Array(await file.arrayBuffer()))
      return converted.ok ? create(converted.value, cleanFileName(importedName(file.name)) ?? 'Imported flow') : converted
    },
    async open(path) {
      return open(path)
    },
    update(doc) {
      if (current) write(current, doc)
    },
    async rename(name) {
      const clean = cleanFileName(name)
      if (!current) return fail('No flow is open.')
      if (!clean) return fail("That name can't be used for a file.")
      const path = pathFor(clean)
      if (path !== current && path in files()) return fail(`There's already a flow named “${clean}”.`)
      const { [current]: text, ...rest } = files()
      save(FILES, { ...rest, [path]: text })
      save(RECENTS, addRecent(recents().filter((r) => r.path !== current), { path, name: clean, openedAt: Date.now() }))
      current = path
      return ok({ path, name: clean })
    },
    async saveAs(doc) {
      const name = freeName(`${current ? nameOf(current) : 'Untitled'} copy`)
      write(pathFor(name), doc)
      opened(pathFor(name), doc)
      return ok({ path: pathFor(name), name })
    },
    async reveal() {},
    async close() {
      current = null
    },
    async recents() {
      const all = files()
      return recents().filter((r) => r.path in all)
    },
    async removeRecent(path) {
      save(RECENTS, recents().filter((r) => r.path !== path))
    },
    async takeQueued() {
      return []
    },
    onOpenRequest() {
      return () => {}
    },
    onMenuCommand(handler) {
      // Mirrors the File menu in src/main/index.ts. The browser keeps ⌘N and ⌘W for itself.
      const keys: Record<string, MenuCommand> = { n: 'new', w: 'close' }
      const altKeys: Record<string, MenuCommand> = { o: 'open', r: 'rename' }
      const shifted: Record<string, MenuCommand> = { o: 'import', s: 'save-as' }
      const listener = (e: KeyboardEvent) => {
        if (!(e.metaKey || e.ctrlKey)) return
        const codeKey = /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase() ?? e.key.toLowerCase()
        const cmd = e.altKey && !e.shiftKey
          ? altKeys[codeKey]
          : e.shiftKey && !e.altKey
            ? shifted[e.key.toLowerCase()]
            : !e.altKey && !e.shiftKey
              ? keys[e.key.toLowerCase()]
              : undefined
        if (!cmd) return
        e.preventDefault()
        handler(cmd)
      }
      window.addEventListener('keydown', listener)
      return () => window.removeEventListener('keydown', listener)
    }
  }
}
