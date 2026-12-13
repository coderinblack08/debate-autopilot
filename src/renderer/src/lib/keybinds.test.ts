import { describe, expect, it } from 'vitest'
import {
  assign,
  checkChord,
  chordOf,
  COMMANDS,
  commandFor,
  DEFAULT_KEYBINDS,
  formatChord,
  resolveKeybinds,
  SHORTCUTS,
  type KeyLike
} from './keybinds'

const press = (key: string, code: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods
})

describe('chordOf', () => {
  it('reads Cmd as Mod on macOS and keeps Ctrl separate', () => {
    expect(chordOf(press('i', 'KeyI', { metaKey: true }), true)).toBe('Mod+I')
    expect(chordOf(press('h', 'KeyH', { ctrlKey: true }), true)).toBe('Ctrl+H')
  })

  it('reads Ctrl as Mod off macOS', () => {
    expect(chordOf(press('i', 'KeyI', { ctrlKey: true }), false)).toBe('Mod+I')
  })

  it('reads symbols from the physical key, since Option and Shift change what they type', () => {
    expect(chordOf(press('≠', 'Equal', { metaKey: true, altKey: true }), true)).toBe('Mod+Alt+=')
    expect(chordOf(press('±', 'Equal', { metaKey: true, altKey: true, shiftKey: true }), true)).toBe('Mod+Alt+Shift+=')
    expect(chordOf(press('–', 'Minus', { metaKey: true, altKey: true }), true)).toBe('Mod+Alt+-')
    expect(chordOf(press('!', 'Digit1', { metaKey: true, shiftKey: true }), true)).toBe('Mod+Shift+1')
  })

  it('follows the layout for letters, falling back to the physical key under Option', () => {
    // Dvorak: the key in QWERTY's G position types I.
    expect(chordOf(press('i', 'KeyG', { metaKey: true }), true)).toBe('Mod+I')
    expect(chordOf(press('Dead', 'KeyI', { metaKey: true, altKey: true }), true)).toBe('Mod+Alt+I')
  })

  it('names keys that have no character', () => {
    expect(chordOf(press('Enter', 'Enter', { metaKey: true }), true)).toBe('Mod+Enter')
    expect(chordOf(press(' ', 'Space', { ctrlKey: true }), true)).toBe('Ctrl+Space')
  })

  it('ignores a modifier pressed on its own, and keys going to an IME', () => {
    expect(chordOf(press('Meta', 'MetaLeft', { metaKey: true }), true)).toBeNull()
    expect(chordOf(press('a', 'KeyA', { isComposing: true }), true)).toBeNull()
  })
})

describe('formatChord', () => {
  it('writes macOS glyphs in Apple order', () => {
    expect(formatChord('Mod+I', true)).toBe('⌘I')
    expect(formatChord('Mod+Alt+Shift+=', true)).toBe('⌥⇧⌘=')
    expect(formatChord('Mod+Ctrl+F', true)).toBe('⌃⌘F')
    expect(formatChord('Mod+Alt+-', true)).toBe('⌥⌘−')
    expect(formatChord('Mod+Enter', true)).toBe('⌘↵')
  })

  it('spells modifiers out elsewhere', () => {
    expect(formatChord('Mod+Alt+Shift+=', false)).toBe('Ctrl+Alt+Shift+=')
    expect(formatChord('Mod+Enter', false)).toBe('Ctrl+Enter')
  })
})

describe('the default shortcuts', () => {
  it('give every command a chord of its own', () => {
    const chords = COMMANDS.map((c) => c.key)
    expect(new Set(chords).size).toBe(chords.length)
    expect(Object.values(DEFAULT_KEYBINDS)).toEqual(chords)
  })

  it('are all chords the user could have recorded themselves', () => {
    for (const c of COMMANDS) {
      const others = { ...DEFAULT_KEYBINDS, [c.id]: null }
      expect(checkChord(others, c.id, c.key, true), c.id).toEqual({ ok: true, from: null })
    }
  })

  it('include Cmd+I for inserting two rows and Cmd+O for toggling blocks', () => {
    expect(commandFor(DEFAULT_KEYBINDS, 'Mod+I')).toBe('insertSpace')
    expect(commandFor(DEFAULT_KEYBINDS, 'Mod+O')).toBe('toggleBlock')
  })

  it('keep Cmd+R for renaming a flow and Ctrl+R for fill right', () => {
    expect(commandFor(DEFAULT_KEYBINDS, chordOf(press('r', 'KeyR', { metaKey: true }), true))).toBe('renameFlow')
    expect(commandFor(DEFAULT_KEYBINDS, chordOf(press('r', 'KeyR', { ctrlKey: true }), true))).toBe('fillRight')
  })

  it('bind Opt+Cmd+N (Ctrl+Alt+N) to toggle the floating note', () => {
    expect(commandFor(DEFAULT_KEYBINDS, chordOf(press('Dead', 'KeyN', { metaKey: true, altKey: true }), true))).toBe(
      'toggleNote'
    )
    expect(commandFor(DEFAULT_KEYBINDS, chordOf(press('n', 'KeyN', { ctrlKey: true, altKey: true }), false))).toBe(
      'toggleNote'
    )
  })

  it('list every command on the cheat sheet once', () => {
    const ids = SHORTCUTS.flatMap((s) => (s.id ? [s.id] : []))
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('resolveKeybinds', () => {
  it('applies saved changes over the defaults', () => {
    const keys = resolveKeybinds({ insertSpace: 'Mod+Shift+I', highlight: null })
    expect(keys.insertSpace).toBe('Mod+Shift+I')
    expect(keys.highlight).toBeNull()
    expect(keys.fillDown).toBe('Mod+D')
  })

  it("lets a saved chord win over another command's default", () => {
    const keys = resolveKeybinds({ highlight: 'Mod+D' })
    expect(keys.highlight).toBe('Mod+D')
    expect(keys.fillDown).toBeNull()
  })

  it('ignores anything that is not a saved shortcut', () => {
    expect(resolveKeybinds(null)).toEqual(DEFAULT_KEYBINDS)
    expect(resolveKeybinds({ fillDown: 7, madeUp: 'Mod+B', highlight: '' })).toEqual(DEFAULT_KEYBINDS)
  })
})

describe('checkChord', () => {
  const check = (chord: string) => checkChord(DEFAULT_KEYBINDS, 'insertSpace', chord, true)

  it('accepts a free chord', () => {
    expect(check('Mod+Shift+I')).toEqual({ ok: true, from: null })
    expect(check('Ctrl+I')).toEqual({ ok: true, from: null })
    expect(check('F6')).toEqual({ ok: true, from: null })
  })

  it("reports which command it would take the chord from", () => {
    expect(check('Mod+D')).toEqual({ ok: true, from: 'fillDown' })
  })

  it('refuses keys that type into a cell', () => {
    expect(check('I').ok).toBe(false)
    expect(check('Shift+I').ok).toBe(false)
    expect(check('Alt+I').ok).toBe(false)
  })

  it('refuses arrows, fixed shortcuts and system shortcuts', () => {
    expect(check('Ctrl+ArrowDown').ok).toBe(false)
    expect(check('Mod+C')).toEqual({ ok: false, reason: "⌘C is used by “Copy”, which can't be changed." })
    expect(check('Mod+3').ok).toBe(false)
    expect(check('Mod+N').ok).toBe(false)
    expect(check('Mod+Alt+O')).toEqual({ ok: false, reason: "⌥⌘O is used by “Open flow file”, which can't be changed." })
    expect(check('Mod+Alt+R')).toEqual({ ok: false, reason: "⌥⌘R is used by “Rename flow file”, which can't be changed." })
    expect(check('Mod+Q').ok).toBe(false)
    expect(check('F2').ok).toBe(false)
  })

  it("won't take the command palette's shortcut", () => {
    expect(check('Mod+K').ok).toBe(false)
    expect(checkChord(DEFAULT_KEYBINDS, 'palette', 'Mod+K', true)).toEqual({ ok: true, from: null })
  })
})

describe('assign', () => {
  it('saves only what differs from the default', () => {
    const changed = assign({}, 'insertSpace', 'Mod+Shift+I')
    expect(changed).toEqual({ insertSpace: 'Mod+Shift+I' })
    expect(assign(changed, 'insertSpace', 'Mod+I')).toEqual({})
  })

  it('takes the chord from the command that had it', () => {
    const keys = resolveKeybinds(assign({}, 'highlight', 'Mod+D'))
    expect(keys.highlight).toBe('Mod+D')
    expect(keys.fillDown).toBeNull()
  })

  it('resets one command by taking its default back', () => {
    const stolen = assign({}, 'highlight', 'Mod+D')
    const keys = resolveKeybinds(assign(stolen, 'fillDown', 'Mod+D'))
    expect(keys.fillDown).toBe('Mod+D')
    expect(keys.highlight).toBeNull()
  })

  it('can leave a command without a shortcut', () => {
    expect(resolveKeybinds(assign({}, 'fillRight', null)).fillRight).toBeNull()
  })
})
