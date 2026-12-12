import { useEffect, useState } from 'react'
import type { Flow, Speech } from './flows'

const KEY = 'debate-autopilot:v2'

interface Persisted {
  flows: Flow[]
  activeId: string | null
  theme: 'dark' | 'light'
  /** User-resized column widths in px, shared by all flows. Unset = fit to window. */
  colWidths: Partial<Record<Speech, number>>
}

const DEFAULTS: Persisted = { flows: [], activeId: null, theme: 'dark', colWidths: {} }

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
