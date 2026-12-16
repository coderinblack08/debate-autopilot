import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AiInput, AiOutput, AiResult, AiRouteName, SavedAccess } from '../shared/ai'
import type {
  BlockfileSummary,
  BlockJumpTarget,
  ExportResult,
  ExportSpeechRequest,
  ReadBlockResult
} from '../shared/blockfile'
import type { BridgeReply, JumpResult } from '../shared/bridge'
import type { GridZoom } from '../shared/view'
import type { DocResult, FlowDocument, MenuCommand, OpenDocument, RecentDocument } from '../shared/document'
import type { CardText } from '../renderer/src/lib/flows'
import type { BackfillSpeech, ParsedSpeech } from '../shared/backfill/types'
import type { UpdateCheck, UpdateState } from '../shared/update'

type Renamed = { path: string; name: string }

/** Subscribe to a main-process event; returns an unsubscribe function. */
function on<T>(channel: string, handler: (value: T) => void) {
  const listener = (_e: IpcRendererEvent, value: T) => handler(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

contextBridge.exposeInMainWorld('api', {
  // Clipboard goes through the main process so copy/paste works regardless of
  // focus or permission state in the renderer.
  readClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', text),

  // Claude calls go out from the main process; see src/main/ai.
  ai: <K extends AiRouteName>(route: K, input: AiInput<K>): Promise<AiResult<AiOutput<K>>> =>
    ipcRenderer.invoke('ai:invoke', route, input),
  /** Whether there's an access code or API key to use Claude with. */
  hasAccess: (): Promise<boolean> => ipcRenderer.invoke('access:has'),
  /** Check an access code or API key and keep it. What's saved never comes back to the window. */
  saveAccess: (text: string): Promise<AiResult<SavedAccess>> => ipcRenderer.invoke('access:save', text),

  // Updating the app in place; see src/main/updater.ts.
  update: {
    get: (): Promise<UpdateState> => ipcRenderer.invoke('update:get'),
    check: (): Promise<UpdateCheck> => ipcRenderer.invoke('update:check'),
    install: (): Promise<DocResult<void>> => ipcRenderer.invoke('update:install'),
    onState: (handler: (state: UpdateState) => void) => on<UpdateState>('update:state', handler)
  },

  /**
   * Answer requests the CardMirror plugin sends to this app (`/flow`, `/reveal`). The main
   * process owns the socket; the handler's reply becomes the HTTP response. Returns an
   * unsubscribe function.
   */
  onBridgeRequest: (handler: (route: string, body: unknown) => BridgeReply | Promise<BridgeReply>) => {
    const listener = async (_e: IpcRendererEvent, msg: { id: string; route: string; body: unknown }) => {
      let reply: BridgeReply
      try {
        reply = await handler(msg.route, msg.body)
      } catch {
        reply = { status: 500, body: { ok: false, error: 'internal' } }
      }
      ipcRenderer.send('bridge:response', { id: msg.id, ...reply })
    }
    ipcRenderer.on('bridge:request', listener)
    return () => {
      ipcRenderer.removeListener('bridge:request', listener)
    }
  },

  /** Ask CardMirror to scroll to and select the line a provenance token names. */
  jumpToSource: (token: string): Promise<JumpResult> => ipcRenderer.invoke('bridge:jump', token),

  // Attached .docx / CardMirror blockfiles and speech export; see src/main/blockfiles.ts.
  blockfile: {
    pick: (): Promise<DocResult<BlockfileSummary | null>> => ipcRenderer.invoke('blockfile:pick'),
    read: (path: string): Promise<DocResult<BlockfileSummary>> => ipcRenderer.invoke('blockfile:read', path),
    readBlock: (path: string, blockIndex: number, heading: string): Promise<DocResult<ReadBlockResult>> =>
      ipcRenderer.invoke('blockfile:read-block', path, blockIndex, heading),
    readCard: (path: string, tag: string, cite?: string): Promise<DocResult<CardText | null>> =>
      ipcRenderer.invoke('blockfile:read-card', path, tag, cite),
    exportSpeech: (req: ExportSpeechRequest): Promise<DocResult<ExportResult | null>> =>
      ipcRenderer.invoke('blockfile:export', req),
    open: (path: string, target?: BlockJumpTarget): Promise<DocResult<void>> =>
      ipcRenderer.invoke('blockfile:open', path, target)
  },
  /** Pick a `.docx` speech document and parse its sections, cards, and analytics for backfilling. */
  pickSpeechDoc: (speech: BackfillSpeech): Promise<DocResult<ParsedSpeech | null>> =>
    ipcRenderer.invoke('speech:pick-docx', speech),

  /** Zoom requests from the View menu (⌘= / ⌘− / ⌘0). Returns an unsubscribe function. */
  onZoom: (handler: (dir: GridZoom) => void) => {
    const listener = (_e: IpcRendererEvent, dir: GridZoom) => handler(dir)
    ipcRenderer.on('view:zoom', listener)
    return () => {
      ipcRenderer.removeListener('view:zoom', listener)
    }
  },

  // Flow files; see src/main/documents.ts. The main process tracks which file is open, so
  // edits only send content.
  doc: {
    create: (): Promise<DocResult<OpenDocument>> => ipcRenderer.invoke('doc:new'),
    /** Write `doc` to a new file in the default folder and open it (used to migrate old data). */
    import: (doc: FlowDocument, name: string): Promise<DocResult<OpenDocument>> =>
      ipcRenderer.invoke('doc:import', doc, name),
    openDialog: (): Promise<DocResult<OpenDocument | null>> => ipcRenderer.invoke('doc:open'),
    /** Pick an ebb flow or a spreadsheet, convert it into a new .flow file, and open that. */
    importDialog: (): Promise<DocResult<OpenDocument | null>> => ipcRenderer.invoke('doc:import-dialog'),
    open: (path: string): Promise<DocResult<OpenDocument>> => ipcRenderer.invoke('doc:open-path', path),
    /**
     * Autosave: the main process writes the latest content shortly after. Sent as the file's
     * text, serialized incrementally by the renderer, so neither side has to copy or
     * stringify the whole round on every edit.
     */
    update: (text: string): void => ipcRenderer.send('doc:update', text),
    rename: (name: string): Promise<DocResult<Renamed>> => ipcRenderer.invoke('doc:rename', name),
    saveAs: (doc: FlowDocument): Promise<DocResult<Renamed | null>> => ipcRenderer.invoke('doc:save-as', doc),
    reveal: (): Promise<void> => ipcRenderer.invoke('doc:reveal'),
    close: (): Promise<void> => ipcRenderer.invoke('doc:close'),
    recents: (): Promise<RecentDocument[]> => ipcRenderer.invoke('recents:list'),
    removeRecent: (path: string): Promise<void> => ipcRenderer.invoke('recents:remove', path),
    /** Files the OS asked us to open (Finder, dock) before the renderer was listening. */
    takeQueued: (): Promise<string[]> => ipcRenderer.invoke('doc:take-queued'),
    onOpenRequest: (handler: (path: string) => void) => on<string>('doc:open-request', handler),
    onMenuCommand: (handler: (cmd: MenuCommand) => void) => on<MenuCommand>('menu:command', handler)
  }
})
