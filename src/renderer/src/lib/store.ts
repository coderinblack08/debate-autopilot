import { useEffect, useState } from 'react'
import type { Flow, Speech } from './flows'

const KEY = 'debate-autopilot:v2'

interface Persisted {
  flows: Flow[]
  activeId: string | null
  theme: 'dark' | 'light'
  /** Where the flow list lives: a sidebar on the left, or tabs across the top. */
  flowLayout: 'sidebar' | 'tabs'
  /** User-resized column widths in px, shared by all flows. Unset = the --grid-col default. */
  colWidths: Partial<Record<Speech, number>>
  /** Flow grid zoom as a scale factor (1 = 100%), shared by all flows. */
  zoom: number
}

const DEFAULTS: Persisted = { flows: [], activeId: null, theme: 'dark', flowLayout: 'tabs', colWidths: {}, zoom: 1 }

function load(): Persisted {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    // fall through to defaults
  }
  return DEFAULTS
}

/** Tiny localStorage-backed state. Swap for a real store / file persistence later. */
export function usePersistedState() {
  const [state, setState] = useState<Persisted>(load)

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(state))
  }, [state])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.theme === 'dark')
  }, [state.theme])

  return [state, setState] as const
}
