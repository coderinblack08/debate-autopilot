import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Fails the build if anything shaped like an Anthropic API key ends up in an
// emitted bundle, e.g. from a MAIN_VITE_/RENDERER_VITE_ env var or a key
// pasted into source. Keys must only ever be read at runtime in main.
export function noSecrets(): Plugin {
  const pattern = /sk-ant-[A-Za-z0-9_-]{16,}/
  return {
    name: 'no-secrets',
    generateBundle(_options, bundle) {
      for (const [file, chunk] of Object.entries(bundle)) {
        const text = chunk.type === 'chunk' ? chunk.code : String(chunk.source)
        if (pattern.test(text)) this.error(`Possible API key found in ${file}. Refusing to emit.`)
      }
    }
  }
}

// Shared with web.vite.config.ts, which serves the same renderer in a plain browser tab.
export const renderer = {
  resolve: {
    alias: { '@': resolve('src/renderer/src') }
  },
  plugins: [react(), tailwindcss(), noSecrets()]
}

export default defineConfig({
  main: { plugins: [noSecrets()] },
  preload: { plugins: [noSecrets()] },
  renderer
})
