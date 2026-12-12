import { contextBridge, ipcRenderer } from 'electron'

// Clipboard goes through the main process so copy/paste works regardless of
// focus or permission state in the renderer.
contextBridge.exposeInMainWorld('api', {
  readClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:write', text)
})
