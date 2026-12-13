/**
 * Keyboard shortcuts: every shortcut the app has (the cheat sheet), which of them the user
 * can rebind, and how a key press is matched against them.
 *
 * A chord is a string like 'Mod+Alt+=': modifiers in the order Mod, Ctrl, Alt, Shift, then
 * one key. 'Mod' is ⌘ on macOS and Ctrl everywhere else, so on macOS ⌃ is a modifier of its
 * own ('Ctrl') and a ⌃ chord never stands in for the ⌘ one.
 */

/** Commands the grid runs on its selection. */
export type GridCommand =
  | 'insertSpace'
  | 'insertRowsAbove'
  | 'insertRowsBelow'
  | 'deleteRows'
  | 'highlight'
  | 'extend'
  | 'toggleBlock'
  | 'fillDown'
  | 'fillRight'
  | 'jumpToSource'
  | 'skipDown'

/** Commands the app runs wherever focus is. */
export type AppCommand =
  | 'palette'
  | 'shortcuts'
  | 'searchCells'
  | 'toggleNote'
  | 'renameFlow'
  | 'nextFlow'
  | 'prevFlow'

export type Command = GridCommand | AppCommand

export type Group = 'Rows' | 'Cells' | 'Editing a cell' | 'Moving around' | 'Flows and commands' | 'File and view'

/** A shortcut the user can rebind. */
export interface CommandDef {
  id: Command
  group: Group
  label: string
  /** The default chord. */
  key: string
  /** Runs while a cell is being edited too, committing the edit first. */
  whileEditing?: true
  /** Can be rebound but not left without a shortcut, since it's the way to everything else. */
  required?: true
}

/** A shortcut that's listed on the cheat sheet but can't be changed. */
export interface FixedDef {
  id?: undefined
  group: Group
  label: string
  /** Every chord this owns, so none of them can be given to a command. */
  keys: string[]
  /** What the cheat sheet shows, when listing every chord would be noise. */
  show?: string[]
}

export type Shortcut = CommandDef | FixedDef

const digits = (prefix: string) => Array.from({ length: 9 }, (_, i) => `${prefix}${i + 1}`)

/** The cheat sheet, in the order it's shown. */
export const SHORTCUTS: Shortcut[] = [
  { id: 'insertSpace', group: 'Rows', label: 'Insert 2 rows below', key: 'Mod+I', whileEditing: true },
  { id: 'insertRowsAbove', group: 'Rows', label: 'Insert row above', key: 'Mod+Alt+=' },
  { id: 'insertRowsBelow', group: 'Rows', label: 'Insert row below', key: 'Mod+Alt+Shift+=' },
  { id: 'deleteRows', group: 'Rows', label: 'Delete selected rows', key: 'Mod+Alt+-' },

  { id: 'highlight', group: 'Cells', label: 'Highlight cells', key: 'Mod+H', whileEditing: true },
  { id: 'extend', group: 'Cells', label: 'Copy card extension', key: 'Mod+E' },
  { id: 'toggleBlock', group: 'Cells', label: 'Expand or collapse block', key: 'Mod+O' },
  { id: 'fillDown', group: 'Cells', label: 'Fill down', key: 'Mod+D' },
  // Excel's binding on the Mac. Cmd+R renames the flow.
  { id: 'fillRight', group: 'Cells', label: 'Fill right', key: 'Ctrl+R' },
  { id: 'jumpToSource', group: 'Cells', label: 'Jump to source in CardMirror', key: 'Mod+J' },
  { group: 'Cells', label: 'Copy', keys: ['Mod+C'] },
  { group: 'Cells', label: 'Cut', keys: ['Mod+X'] },
  { group: 'Cells', label: 'Paste', keys: ['Mod+V'] },
  { group: 'Cells', label: 'Undo', keys: ['Mod+Z'] },
  { group: 'Cells', label: 'Redo', keys: ['Mod+Shift+Z', 'Mod+Y'] },
  { group: 'Cells', label: 'Clear cells', keys: ['Backspace', 'Delete'], show: ['Backspace'] },
  { group: 'Cells', label: 'Select all', keys: ['Mod+A'] },

  { group: 'Editing a cell', label: 'Edit the cell', keys: ['Enter', 'F2'] },
  { group: 'Editing a cell', label: 'Finish and move down', keys: ['Enter'] },
  { group: 'Editing a cell', label: 'Finish and move right or left', keys: ['Tab', 'Shift+Tab'] },
  { group: 'Editing a cell', label: 'Line break inside the cell', keys: ['Shift+Enter', 'Alt+Enter'] },
  { group: 'Editing a cell', label: 'Cancel the edit', keys: ['Escape'] },

  { group: 'Moving around', label: 'Move', keys: ['Arrows'] },
  { group: 'Moving around', label: 'Extend the selection', keys: ['Shift+Arrows'] },
  { group: 'Moving around', label: 'Jump to the edge of a block', keys: ['Mod+Arrows'] },
  { id: 'skipDown', group: 'Moving around', label: 'Move down 3 rows', key: 'Mod+Enter', whileEditing: true },
  { group: 'Moving around', label: 'Move up a row', keys: ['Shift+Enter'] },
  { group: 'Moving around', label: 'Next or previous cell', keys: ['Tab', 'Shift+Tab'] },
  { group: 'Moving around', label: 'Start or end of the row', keys: ['Home', 'End'] },
  {
    group: 'Moving around',
    label: 'First or last cell',
    keys: ['Mod+Home', 'Mod+End', 'Mod+Shift+Home', 'Mod+Shift+End'],
    show: ['Mod+Home', 'Mod+End']
  },
  { group: 'Moving around', label: 'Page up or down', keys: ['PageUp', 'PageDown'] },

  { id: 'palette', group: 'Flows and commands', label: 'Command palette', key: 'Mod+K', required: true },
  { id: 'shortcuts', group: 'Flows and commands', label: 'Keyboard shortcuts', key: 'Mod+/' },
  { id: 'searchCells', group: 'Flows and commands', label: 'Search cells', key: 'Mod+P' },
  { id: 'toggleNote', group: 'Flows and commands', label: 'Toggle floating note', key: 'Mod+Alt+N' },
  { id: 'renameFlow', group: 'Flows and commands', label: 'Rename flow', key: 'Mod+R' },
  { id: 'nextFlow', group: 'Flows and commands', label: 'Next flow', key: 'Mod+]' },
  { id: 'prevFlow', group: 'Flows and commands', label: 'Previous flow', key: 'Mod+[' },
  { group: 'Flows and commands', label: 'Go to flow 1–9', keys: digits('Mod+'), show: ['Mod+1', '…', 'Mod+9'] },

  // These are accelerators on the native menu (src/main/index.ts), which the renderer can't move.
  { group: 'File and view', label: 'New flow file', keys: ['Mod+N'] },
  { group: 'File and view', label: 'Open flow file', keys: ['Mod+Alt+O'] },
  { group: 'File and view', label: 'Import from ebb or Excel', keys: ['Mod+Shift+O'] },
  { group: 'File and view', label: 'Rename flow file', keys: ['Mod+Alt+R'] },
  { group: 'File and view', label: 'Save a copy as', keys: ['Mod+Shift+S'] },
  { group: 'File and view', label: 'Close flow file', keys: ['Mod+W'] },
  { group: 'File and view', label: 'Zoom in', keys: ['Mod+=', 'Mod+Shift+='], show: ['Mod+='] },
  { group: 'File and view', label: 'Zoom out', keys: ['Mod+-'] },
  { group: 'File and view', label: 'Reset zoom to 100%', keys: ['Mod+0'] }
]

export const COMMANDS = SHORTCUTS.filter((s): s is CommandDef => s.id !== undefined)
const FIXED = SHORTCUTS.filter((s): s is FixedDef => s.id === undefined)

/** Chords the system or the rest of the native menu owns, which aren't on the cheat sheet. */
const SYSTEM: Record<string, string> = {
  'Mod+Q': 'Quit',
  'Mod+M': 'Minimize',
  'Mod+Alt+H': 'Hide Others',
  'Mod+Ctrl+F': 'Full Screen',
  'Mod+Alt+I': 'Developer Tools',
  'Mod+Shift+R': 'Reload'
}

/** The chord for every command, or null for a command the user left without one. */
export type Keybinds = Record<Command, string | null>

/** What's saved: only the commands the user changed, so new defaults still reach everyone else. */
export type Overrides = Partial<Record<Command, string | null>>

export const commandDef = (id: Command) => COMMANDS.find((c) => c.id === id)!

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

// --- reading a key press ---------------------------------------------------

/** The parts of a KeyboardEvent a chord is read from. */
export interface KeyLike {
  key: string
  code: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  isComposing?: boolean
}

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'AltGraph', 'Shift', 'CapsLock', 'Fn', 'Hyper', 'Super'])

const SYMBOL_CODES: Record<string, string> = {
  Equal: '=',
  Minus: '-',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  Space: 'Space'
}

/**
 * Digits and symbols are read from the physical key, because Shift and Option change what
 * they type (⌥= types ≠, ⇧= types +). Letters follow the keyboard layout, so ⌘I is the key
 * labeled I on Dvorak too, except where Option has turned the letter into a symbol or a
 * dead key, and then the physical key is all there is to go on.
 */
function keyOf(e: KeyLike): string | null {
  if (e.isComposing || MODIFIER_KEYS.has(e.key)) return null
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5)
  if (e.code in SYMBOL_CODES) return SYMBOL_CODES[e.code]
  if (/^[a-z]$/i.test(e.key)) return e.key.toUpperCase()
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3)
  // Something else printable, like a numpad key: name it by its key so '+' can't appear in a chord.
  if (e.key.length === 1 || e.key === 'Dead' || e.key === 'Unidentified') return e.code || null
  return e.key
}

/** The chord a key press makes, or null for a modifier on its own. */
export function chordOf(e: KeyLike, mac = IS_MAC): string | null {
  const key = keyOf(e)
  if (!key) return null
  const mods: string[] = []
  if (mac ? e.metaKey : e.ctrlKey) mods.push('Mod')
  if (mac ? e.ctrlKey : e.metaKey) mods.push(mac ? 'Ctrl' : 'Meta')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  return [...mods, key].join('+')
}

// --- showing a chord -------------------------------------------------------

const MAC_MODS: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘' }
const PC_MODS: Record<string, string> = { Mod: 'Ctrl', Meta: 'Win' }
const MAC_KEYS: Record<string, string> = { Enter: '↵', Tab: '⇥', Backspace: '⌫', Delete: '⌦' }
const KEYS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  '-': '−'
}

function parse(chord: string) {
  const parts = chord.split('+')
  return { mods: parts.slice(0, -1), key: parts[parts.length - 1] }
}

/** A chord the way it's written on screen: ⌥⇧⌘= on macOS, Ctrl+Alt+Shift+= elsewhere. */
export function formatChord(chord: string, mac = IS_MAC): string {
  const { mods, key } = parse(chord)
  const label = (mac && MAC_KEYS[key]) || KEYS[key] || key
  if (!mac) return [...mods.map((m) => PC_MODS[m] ?? m), label].join('+')
  // Apple's order for modifier glyphs, which isn't the order chords are stored in.
  return ['Ctrl', 'Alt', 'Shift', 'Mod'].filter((m) => mods.includes(m)).map((m) => MAC_MODS[m]).join('') + label
}

// --- the user's bindings ---------------------------------------------------

/**
 * Defaults with the user's changes on top. A changed command keeps its chord even if a
 * default now wants the same one (a shortcut added in a later version, say): the default
 * gives way and that command goes without, so nothing the user set stops working.
 */
export function resolveKeybinds(overrides: unknown): Keybinds {
  const saved = (overrides && typeof overrides === 'object' ? overrides : {}) as Record<string, unknown>
  const out = {} as Keybinds
  const taken = new Set<string>()
  const claim = (chord: string | null) => {
    if (chord === null || taken.has(chord)) return null
    taken.add(chord)
    return chord
  }
  for (const { id } of COMMANDS) {
    const chord = saved[id]
    if (chord === null || (typeof chord === 'string' && chord)) out[id] = claim(chord)
  }
  for (const { id, key } of COMMANDS) if (!(id in out)) out[id] = claim(key)
  return out
}

export const DEFAULT_KEYBINDS = resolveKeybinds({})

/** The command a chord runs, if any. */
export function commandFor(keys: Keybinds, chord: string | null): Command | null {
  if (!chord) return null
  return COMMANDS.find((c) => keys[c.id] === chord)?.id ?? null
}

export type Verdict =
  /** `from` is the command that had this chord and will lose it. */
  | { ok: true; from: Command | null }
  | { ok: false; reason: string }

/** Whether `chord` can become the shortcut for `id`, and what it would take the chord from. */
export function checkChord(keys: Keybinds, id: Command, chord: string, mac = IS_MAC): Verdict {
  const { mods, key } = parse(chord)
  const shown = formatChord(chord, mac)
  // A bare key, or one with only Shift or Option, is something you type into a cell.
  if (!mods.some((m) => m !== 'Alt' && m !== 'Shift') && !/^F\d+$/.test(key))
    return { ok: false, reason: `A shortcut needs ${mac ? '⌘ or ⌃' : 'Ctrl'} in it.` }
  if (key.startsWith('Arrow')) return { ok: false, reason: 'The arrow keys always move around the grid.' }
  const fixed = FIXED.find((s) => s.keys.includes(chord))?.label ?? SYSTEM[chord]
  if (fixed) return { ok: false, reason: `${shown} is used by “${fixed}”, which can't be changed.` }
  const holder = COMMANDS.find((c) => c.id !== id && keys[c.id] === chord)
  if (holder?.required)
    return { ok: false, reason: `${shown} is used by “${holder.label}”. Give that a different shortcut first.` }
  return { ok: true, from: holder?.id ?? null }
}

/**
 * Give `id` a chord (null leaves it without one). A chord belongs to whichever command
 * was given it last, so any other command using it loses its shortcut.
 */
export function assign(overrides: Overrides, id: Command, chord: string | null): Overrides {
  const current = resolveKeybinds(overrides)
  const next: Overrides = { ...overrides }
  if (chord) for (const c of COMMANDS) if (c.id !== id && current[c.id] === chord) next[c.id] = null
  if (chord === commandDef(id).key) delete next[id]
  else next[id] = chord
  return next
}
