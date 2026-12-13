import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { renderer } from './electron.vite.config'

// `pnpm dev:web`: the renderer alone, served to an ordinary browser tab so UI changes can be
// checked without the Electron window. src/renderer/src/lib/browserApi.ts stands in for the
// preload's window.api there.
export default defineConfig({
  ...renderer,
  root: resolve('src/renderer')
})
