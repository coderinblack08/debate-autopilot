import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { documentSerializer, parseDocument, serializeDocument, type FlowDocument } from '../shared/document'

// Just enough of Electron to drive the document handlers without a window.
const h = vi.hoisted(() => ({
  dir: '',
  invoke: {} as Record<string, (e: unknown, ...args: unknown[]) => unknown>,
  send: {} as Record<string, (e: unknown, ...args: unknown[]) => void>
}))
vi.mock('electron', () => ({
  app: {
    on: () => {},
    getPath: () => h.dir,
    isPackaged: false,
    getAppPath: () => '/apps/debate-autopilot',
    addRecentDocument: () => {}
  },
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] },
  dialog: {},
  shell: {},
  ipcMain: {
    handle: (channel: string, fn: (e: unknown, ...args: unknown[]) => unknown) => (h.invoke[channel] = fn),
    on: (channel: string, fn: (e: unknown, ...args: unknown[]) => void) => (h.send[channel] = fn)
  }
}))

const doc: FlowDocument = {
  activeSheet: 'a',
  sheets: [{ id: 'a', name: 'Adv', side: 'aff', rows: [{ '1AC': 'Warming', src: { '1AC': { token: 't' } } }] }],
  notes: 'RFD'
}
const event = { sender: { id: 1 } }

describe('document autosave', () => {
  let path: string

  beforeAll(async () => {
    h.dir = mkdtempSync(join(tmpdir(), 'autopilot-docs-'))
    const { registerDocumentHandlers } = await import('./documents')
    registerDocumentHandlers()
  })

  async function openFresh() {
    path = join(h.dir, `Round ${Math.random().toString(36).slice(2)}.flow`)
    writeFileSync(path, serializeDocument(doc))
    const result = (await h.invoke['doc:open-path'](event, path)) as { ok: boolean }
    expect(result.ok).toBe(true)
  }

  afterEach(() => vi.useRealTimers())

  it('writes the text the renderer sends, shortly after', async () => {
    await openFresh()
    vi.useFakeTimers()
    const edited: FlowDocument = { ...doc, sheets: [{ ...doc.sheets[0], rows: [{ '1AC': 'Edited' }] }] }
    const text = documentSerializer()(edited)
    h.send['doc:update'](event, text)
    expect(readFileSync(path, 'utf8')).toBe(serializeDocument(doc)) // not yet
    vi.advanceTimersByTime(300)
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(parseDocument(readFileSync(path, 'utf8'))).toEqual({ ok: true, value: edited })
  })

  it('keeps only the latest of several quick updates', async () => {
    await openFresh()
    vi.useFakeTimers()
    const serialize = documentSerializer()
    let latest = ''
    for (let i = 0; i < 5; i++) {
      latest = serialize({ ...doc, notes: `note ${i}` })
      h.send['doc:update'](event, latest)
      vi.advanceTimersByTime(100)
    }
    vi.advanceTimersByTime(300)
    expect(readFileSync(path, 'utf8')).toBe(latest)
  })

  it('writes a pending update right away when the file closes', async () => {
    await openFresh()
    const text = documentSerializer()({ ...doc, notes: 'closing' })
    h.send['doc:update'](event, text)
    await h.invoke['doc:close'](event)
    expect(readFileSync(path, 'utf8')).toBe(text)
  })

  it('ignores an update that is not text', async () => {
    await openFresh()
    vi.useFakeTimers()
    h.send['doc:update'](event, doc)
    vi.advanceTimersByTime(1000)
    expect(readFileSync(path, 'utf8')).toBe(serializeDocument(doc))
  })
})
