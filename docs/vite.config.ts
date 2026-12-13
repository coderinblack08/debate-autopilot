import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Design system docs: `pnpm docs:dev` serves it, `pnpm docs:build` writes docs/dist.
export default defineConfig({
  root: resolve(__dirname),
  base: './',
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve(__dirname, 'dist'), emptyOutDir: true }
})
