/// <reference types="vite/client" />

interface Window {
  api: {
    readClipboard(): Promise<string>
    writeClipboard(text: string): Promise<void>
  }
}
