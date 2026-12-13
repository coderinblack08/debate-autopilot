import type { GridZoom } from '../../../shared/view'
import { browserDocs } from './browserDocs'

/**
 * A stand-in for the preload's `window.api` when the renderer runs in a plain browser tab
 * (`pnpm dev:web`), so agents can check UI changes in a browser instead of driving the
 * Electron window. Only what the browser can do itself is real: clipboard goes through
 * `navigator.clipboard` (falling back to an in-page buffer when the page lacks permission),
 * and the grid zoom shortcuts are read from the keyboard since there's no native menu.
 * Claude calls and the CardMirror bridge live in the main process, so they report that
 * they're unavailable here. Flow files are kept in localStorage (see browserDocs).
 */
export function installBrowserApi(): void {
  if (window.api) return

  // The system clipboard refuses writes from an unfocused tab and reads without a user
  // gesture, which happens constantly in an automated preview. So keep the last copy here,
  // and only trust the system clipboard when that copy actually reached it.
  let buffer = ''
  let synced = false

  window.api = {
    async readClipboard() {
      if (!synced) return buffer
      try {
        return await navigator.clipboard.readText()
      } catch {
        return buffer
      }
    },
    async writeClipboard(text) {
      buffer = text
      try {
        await navigator.clipboard.writeText(text)
        synced = true
      } catch {
        synced = false
      }
    },
    async ai() {
      return {
        ok: false,
        error: { code: 'not_configured', message: 'Claude runs in the Electron app; it is unavailable in the browser preview.' }
      }
    },
    onBridgeRequest() {
      return () => {}
    },
    async jumpToSource() {
      return { ok: false, error: 'CardMirror is only reachable from the Electron app.' }
    },
    onZoom(handler) {
      // Mirrors the View menu accelerators in src/main/index.ts (⌘= / ⌘+ / ⌘− / ⌘0).
      const keys: Record<string, GridZoom> = { '=': 'in', '+': 'in', '-': 'out', '0': 'reset' }
      const listener = (e: KeyboardEvent) => {
        const dir = keys[e.key]
        if (!dir || !(e.metaKey || e.ctrlKey) || e.altKey) return
        e.preventDefault()
        handler(dir)
      }
      window.addEventListener('keydown', listener)
      return () => window.removeEventListener('keydown', listener)
    },
    doc: browserDocs()
  }
}
