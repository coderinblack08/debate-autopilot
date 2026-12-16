import { useEffect, useSyncExternalStore } from 'react'
import { isNoteRect, type NoteRect } from '@autopilot/ui'
import type { Flow, Speech } from './flows'
import type { Overrides } from './keybinds'
import { sanitizePreambles, type PreambleBlock } from './preamble'

const KEY = 'debate-autopilot:v2'

/** App-wide preferences. Flows themselves live in .flow files (see src/main/documents.ts). */
export interface Prefs {
  theme: 'dark' | 'light'
  /** Where the flow list lives: a sidebar on the left, or tabs across the top. */
  flowLayout: 'sidebar' | 'tabs'
  /** User-resized column widths in px, shared by all flows. Unset = the --grid-col default. */
  colWidths: Partial<Record<Speech, number>>
  /** Flow grid zoom as a scale factor (1 = 100%), shared by all flows. */
  zoom: number
  /** Keyboard shortcuts the user changed from the defaults (see keybinds.ts). */
  keybinds: Overrides
  /** Whether the row-number gutter on the left of the flow grid is shown. */
  showRowNumbers: boolean
  /** Freeform natural-language flow abbreviations (e.g. "pdb = perm do both") given to Claude for block matching. */
  abbreviations: string
  /** Ordered preamble blocks per attached blockfile path, inserted at the top of a flow when matching 2AC answers. */
  blockfilePreambles: Record<string, PreambleBlock[]>
  /** Saved position and size of the floating note, or null for the default bottom-right spot. */
  noteRect: NoteRect | null
  /** Whether the user passed on entering an access code or API key at launch, so it isn't asked every time. */
  skippedAccess: boolean
}

/**
 * Before flow files, every sheet lived here too. These fields are read once, moved into a
 * file by `takeLegacyFlows`, and then dropped from storage.
 */
interface Legacy {
  flows?: Flow[]
  activeId?: string | null
}

const DEFAULTS: Prefs = {
  theme: 'dark',
  flowLayout: 'tabs',
  colWidths: {},
  zoom: 1,
  keybinds: {},
  showRowNumbers: true,
  abbreviations: '',
  blockfilePreambles: {},
  noteRect: null,
  skippedAccess: false
}

function read(): Prefs & Legacy {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    // fall through to defaults
  }
  return DEFAULTS
}

function prefsOf({
  theme,
  flowLayout,
  colWidths,
  zoom,
  keybinds,
  showRowNumbers,
  abbreviations,
  blockfilePreambles,
  noteRect,
  skippedAccess
}: Prefs): Prefs {
  return {
    theme,
    flowLayout,
    colWidths,
    zoom,
    keybinds,
    showRowNumbers,
    abbreviations: typeof abbreviations === 'string' ? abbreviations : '',
    blockfilePreambles: sanitizePreambles(blockfilePreambles),
    noteRect: isNoteRect(noteRect) ? noteRect : null,
    skippedAccess: skippedAccess === true
  }
}

const initial = read()
let prefs: Prefs = prefsOf(initial)
// Whether pre-file sheets are still waiting in storage. Tracked here so a prefs change
// (one per mousemove while resizing a column) needn't read and parse storage to keep them.
let hasLegacy = initial.flows !== undefined
const listeners = new Set<() => void>()

function write(next: Prefs & Legacy) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Storage full or unavailable: prefs just won't stick.
  }
}

export function setPrefs(fn: (p: Prefs) => Prefs) {
  const next = fn(prefs)
  if (next === prefs) return
  prefs = next
  // Leave legacy flows in place until they've been migrated.
  if (hasLegacy) {
    const { flows, activeId } = read()
    write(flows ? { ...prefs, flows, activeId } : prefs)
  } else {
    write(prefs)
  }
  listeners.forEach((l) => l())
}

/** Preferences shared by the start screen and the editor, persisted to localStorage. */
export function usePrefs() {
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => prefs
  )

  useEffect(() => {
    document.documentElement.classList.toggle('dark', value.theme === 'dark')
  }, [value.theme])

  return [value, setPrefs] as const
}

/** Sheets saved by a version before flow files, if any are still waiting to be moved into one. */
export function legacyFlows(): { flows: Flow[]; activeId: string | null } | null {
  const { flows, activeId } = read()
  return Array.isArray(flows) && flows.length > 0 ? { flows, activeId: activeId ?? null } : null
}

/** Forget the pre-file sheets, once they're safely in a file. */
export function clearLegacyFlows() {
  hasLegacy = false
  write(prefs)
}
