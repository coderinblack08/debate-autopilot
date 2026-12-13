import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AiInput, AiOutput, AiResult, AiRouteName } from '../shared/ai'
import type { BridgeReply, JumpResult } from '../shared/bridge'
import type { GridZoom } from '../shared/view'

contextBridge.exposeInMainWorld('api', {
  // Clipboard goes through the main process so copy/paste works regardless of
  // focus or permission state in the renderer.
  readClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', text),

  // All Claude calls run in the main process; see src/main/ai.
  ai: <K extends AiRouteName>(route: K, input: AiInput<K>): Promise<AiResult<AiOutput<K>>> =>
    ipcRenderer.invoke('ai:invoke', route, input),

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

  /** Zoom requests from the View menu (⌘= / ⌘− / ⌘0). Returns an unsubscribe function. */
  onZoom: (handler: (dir: GridZoom) => void) => {
    const listener = (_e: IpcRendererEvent, dir: GridZoom) => handler(dir)
    ipcRenderer.on('view:zoom', listener)
    return () => {
      ipcRenderer.removeListener('view:zoom', listener)
    }
  }
})
