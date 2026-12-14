import { describe, expect, it } from 'vitest'
import { parseDocument, serializeDocument } from '../../../shared/document'
import { isBlockHeaderExpandable } from './expandBlock'
import { extendCardAction } from './extendCard'
import { speechesFor, type Flow } from './flows'
import { getCell, getSource } from './grid'
import { COMMANDS, DEFAULT_KEYBINDS, SHORTCUTS, type KeyLike } from './keybinds'
import {
  CHAPTERS,
  chordFor,
  keySignals,
  practiceRound,
  stateSignals,
  tasksDone,
  type Line,
  type TourState
} from './walkthrough'

const press = (key: string, mods: Partial<KeyLike> = {}, code = ''): KeyLike => ({
  key,
  code: code || (key.length === 1 ? `Key${key.toUpperCase()}` : key),
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods
})
const cmd = { metaKey: true }
const signals = (e: KeyLike, target: 'grid' | 'editing' | 'elsewhere' = 'grid') =>
  keySignals(e, DEFAULT_KEYBINDS, target, true)

const lines: Line[] = CHAPTERS.flatMap((c) => [...c.tasks, ...(c.more ?? [])])
const shown = new Set(lines.flatMap((l) => l.keys ?? []))

describe('the chapters', () => {
  it('show every shortcut that can be rebound', () => {
    // A new command belongs in a chapter, as a task or under "Also".
    expect(COMMANDS.filter((c) => !shown.has(c.id)).map((c) => c.id)).toEqual([])
  })

  it('show every fixed shortcut on the cheat sheet', () => {
    const missing = SHORTCUTS.filter((s) => !s.id && !s.keys.some((k) => shown.has(k))).map((s) => s.label)
    expect(missing).toEqual([])
  })

  it('name commands by id, so a line shows whatever key the user gave it', () => {
    expect(chordFor('highlight', { ...DEFAULT_KEYBINDS, highlight: 'Mod+Shift+H' })).toBe('Mod+Shift+H')
    expect(chordFor('highlight', { ...DEFAULT_KEYBINDS, highlight: null })).toBeNull()
    expect(chordFor('Mod+Z', DEFAULT_KEYBINDS)).toBe('Mod+Z')
  })

  it('have unique ids and line texts, which key the panel', () => {
    expect(new Set(CHAPTERS.map((c) => c.id)).size).toBe(CHAPTERS.length)
    for (const c of CHAPTERS) {
      const texts = [...c.tasks, ...(c.more ?? [])].map((l) => l.text)
      expect(new Set(texts).size).toBe(texts.length)
    }
  })

  it('tick a task only once everything it needs has been seen', () => {
    const edit = CHAPTERS.find((c) => c.id === 'edit')!
    const copyPaste = edit.tasks.findIndex((t) => t.needs.includes('paste'))
    expect(tasksDone(edit, ['copy'])[copyPaste]).toBe(false)
    expect(tasksDone(edit, ['copy', 'paste'])[copyPaste]).toBe(true)
    expect(tasksDone(edit, ['copy', 'paste']).filter(Boolean)).toHaveLength(1)
  })
})

describe('the practice round', () => {
  const round = practiceRound()
  const flow = (side: 'aff' | 'neg') => round.sheets.find((f) => f.side === side)!
  const cells = (f: Flow) => {
    const speeches = speechesFor(f.side)
    return f.rows.flatMap((_, r) =>
      speeches.map((_, c) => ({ text: getCell(f.rows, speeches, r, c), source: getSource(f.rows, speeches, r, c) }))
    )
  }

  it('survives being saved as a copy and opened again', () => {
    const parsed = parseDocument(serializeDocument(round))
    expect(parsed).toEqual({ ok: true, value: round })
  })

  it('has a block to expand and cards Claude can extend', () => {
    const sent = cells(flow('neg')).filter((c) => c.source)
    expect(sent.filter((c) => isBlockHeaderExpandable(c.source, false))).toHaveLength(1)
    const extendable = sent.filter((c) => extendCardAction(c.text, c.source, false).kind === 'extend')
    expect(extendable.map((c) => c.text.split('\n')[1])).toEqual(['Okafor 26', 'Lindqvist 25', 'Marchetti 24'])
  })

  it('puts the cursor on real cells when a chapter opens', () => {
    const at = (id: string) => {
      const target = CHAPTERS.find((c) => c.id === id)!.scene!(round.sheets)!
      const f = round.sheets.find((s) => s.id === target.flowId)!
      const speeches = speechesFor(f.side)
      return {
        speech: speeches[target.pos.c],
        text: getCell(f.rows, speeches, target.pos.r, target.pos.c)
      }
    }
    expect(at('flow')).toEqual({ speech: '2AC', text: '' })
    expect(at('cardmirror')).toEqual({ speech: '2NC', text: 'AT: Non-unique' })
    expect(at('claude')).toEqual({ speech: '1NC', text: 'Economy is recovering now\nOkafor 26' })
  })

  it('finds a sent cell after rows above it move, and gives up once it is gone', () => {
    const scene = CHAPTERS.find((c) => c.id === 'claude')!.scene!
    const moved = round.sheets.map((f) => (f.side === 'neg' ? { ...f, rows: [{}, {}, ...f.rows] } : f))
    expect(scene(moved)?.pos).toEqual({ r: 3, c: 0 })
    expect(scene(round.sheets.filter((f) => f.side === 'aff'))).toBeNull()
  })
})

describe('keySignals', () => {
  it('reads grid commands from whatever key they are bound to', () => {
    expect(signals(press('i', cmd))).toEqual(['cmd:insertSpace'])
    expect(keySignals(press('i', cmd), { ...DEFAULT_KEYBINDS, insertSpace: 'Mod+L' }, 'grid', true)).toEqual([])
    expect(keySignals(press('l', cmd), { ...DEFAULT_KEYBINDS, insertSpace: 'Mod+L' }, 'grid', true)).toEqual([
      'cmd:insertSpace'
    ])
  })

  it('counts a command mid-edit only if it runs mid-edit', () => {
    expect(signals(press('i', cmd), 'editing')).toEqual(['cmd:insertSpace'])
    expect(signals(press('d', cmd), 'editing')).toEqual([])
    expect(signals(press('d', cmd), 'grid')).toEqual(['cmd:fillDown'])
  })

  it('tells finishing a cell from starting to edit one', () => {
    expect(signals(press('Enter'), 'editing')).toEqual(['commitDown'])
    expect(signals(press('Tab'), 'editing')).toEqual(['commitRight'])
    expect(signals(press('Enter'), 'grid')).toEqual([])
    // Shift+Enter mid-edit is a line break, not a finish.
    expect(signals(press('Enter', { shiftKey: true }), 'editing')).toEqual([])
  })

  it('tells the three kinds of arrow movement apart', () => {
    expect(signals(press('ArrowDown'))).toEqual(['move'])
    expect(signals(press('ArrowDown', cmd))).toEqual(['jump'])
    expect(signals(press('ArrowDown', { shiftKey: true }))).toEqual(['extendSelection'])
    expect(signals(press('ArrowDown', { metaKey: true, shiftKey: true }))).toEqual(['extendSelection', 'jump'])
    // Arrows mid-edit move the caret or commit; neither is one of these.
    expect(signals(press('ArrowDown'), 'editing')).toEqual([])
    // The walkthrough's own next and back keys.
    expect(signals(press('ArrowRight', { metaKey: true, altKey: true }))).toEqual([])
  })

  it('reads the clipboard and undo keys in the grid only', () => {
    expect(signals(press('c', cmd))).toEqual(['copy'])
    expect(signals(press('x', cmd))).toEqual(['copy'])
    expect(signals(press('v', cmd))).toEqual(['paste'])
    expect(signals(press('z', cmd))).toEqual(['undo'])
    expect(signals(press('z', cmd), 'editing')).toEqual([])
    expect(signals(press('c', cmd), 'elsewhere')).toEqual([])
  })

  it('reads ⌘1 to ⌘9 from anywhere', () => {
    expect(signals(press('2', cmd, 'Digit2'), 'elsewhere')).toEqual(['gotoFlow'])
    expect(signals(press('0', cmd, 'Digit0'), 'elsewhere')).toEqual([])
  })

  it('ignores a modifier on its own', () => {
    expect(signals(press('Meta', cmd, 'MetaLeft'))).toEqual([])
  })
})

describe('stateSignals', () => {
  const { sheets } = practiceRound()
  const base: TourState = {
    flows: sheets,
    activeId: sheets[0].id,
    renaming: false,
    palette: false,
    search: false,
    shortcuts: false,
    note: false,
    abbreviations: false,
    exportDialog: false,
    zoom: 1,
    flowing: null
  }
  const after = (change: Partial<TourState>) => stateSignals(base, { ...base, ...change })

  it('sees nothing when nothing changed', () => {
    expect(after({})).toEqual([])
  })

  it('sees an overlay open, but not close', () => {
    expect(after({ palette: true })).toEqual(['palette'])
    expect(after({ search: true })).toEqual(['search'])
    expect(after({ note: true })).toEqual(['note'])
    expect(after({ shortcuts: true })).toEqual(['shortcuts'])
    expect(after({ abbreviations: true })).toEqual(['abbreviations'])
    expect(after({ exportDialog: true })).toEqual(['export'])
    expect(stateSignals({ ...base, palette: true }, base)).toEqual([])
  })

  it('sees a rename start, a zoom and a speech pick', () => {
    expect(after({ renaming: true })).toEqual(['rename'])
    expect(after({ zoom: 1.1 })).toEqual(['zoom'])
    expect(after({ flowing: { speech: '2AC' } })).toEqual(['flowSpeech'])
    // Picking the same speech again is a new object, and still a pick.
    const picked = { ...base, flowing: { speech: '2AC' } }
    expect(stateSignals(picked, { ...picked, flowing: { speech: '2AC' } })).toEqual(['flowSpeech'])
  })

  it('tells switching flows from adding or deleting one', () => {
    expect(after({ activeId: sheets[1].id })).toEqual(['switchFlow'])
    const added: Flow = { id: 'new', name: 'Off 2', side: 'neg', rows: [] }
    expect(after({ flows: [...sheets, added], activeId: 'new' })).toEqual(['addFlow'])
    expect(after({ flows: [sheets[1]], activeId: sheets[1].id })).toEqual([])
  })

  it('sees a highlight go on or come off, and a block expand', () => {
    const edit = (rows: (flow: Flow) => Flow['rows']) => sheets.map((f) => ({ ...f, rows: rows(f) }))
    const highlighted = edit((f) => f.rows.map((row, r) => (r === 0 ? { ...row, hl: { '1NC': true as const } } : row)))
    expect(after({ flows: highlighted })).toEqual(['highlight'])
    expect(stateSignals({ ...base, flows: highlighted }, base)).toEqual(['highlight'])

    const expanded = edit((f) =>
      f.rows.map((row) =>
        row.src?.['2NC'] ? { ...row, src: { ...row.src, '2NC': { ...row.src['2NC'], expandedBlockId: 'g' } } } : row
      )
    )
    expect(after({ flows: expanded })).toEqual(['expandBlock'])
    // Collapsing isn't the task.
    expect(stateSignals({ ...base, flows: expanded }, base)).toEqual([])
    // Typing changes the flows without doing either.
    expect(after({ flows: edit((f) => [...f.rows, { '2AC': 'x' }]) })).toEqual([])
  })
})
