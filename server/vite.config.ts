import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { noSecrets } from '../electron.vite.config'

// Bundles the Worker. Vite rather than Wrangler's own bundler because the routes import their
// prompts with `?raw`, which only Vite understands. wrangler.jsonc runs this before a deploy.
export default defineConfig({
  root: __dirname,
  plugins: [noSecrets()],
  ssr: { noExternal: true, resolve: { conditions: ['workerd', 'worker', 'import', 'default'] } },
  build: {
    ssr: 'src/index.ts',
    outDir: resolve(__dirname, '../out/server'),
    emptyOutDir: true,
    target: 'es2022',
    // One file: split chunks would share helpers through extra exports, which Workers reject.
    rollupOptions: { output: { entryFileNames: 'index.js', codeSplitting: false } }
  }
})
