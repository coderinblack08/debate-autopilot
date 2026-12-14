/**
 * The walkthrough: a practice round and a list of chapters that teach the app by having the
 * user do each thing in it. Everything here is data and pure functions; useWalkthrough
 * watches the app and Walkthrough.tsx draws the panel.
 *
 * A task is done when the app has seen the signals it needs. Signals come from two places:
 * a key press that means something in the grid (`keySignals`), and a change in the app's
 * state, like a dialog opening or a flow being added (`stateSignals`). Watching for the
 * effect where there is one means a task is ticked however it was done: by its key, from the
 * palette, or with the mouse.
 */
import type { FlowDocument } from '../../../shared/document'
import { speechesFor, type BlockItem, type CellSource, type Flow, type Row } from './flows'
import type { Pos } from './grid'
import {
  chordOf,
  commandDef,
  commandFor,
  type Command,
  type GridCommand,
  type KeyLike,
  type Keybinds
} from './keybinds'

// --- the practice round ------------------------------------------------------

export const PRACTICE_NAME = 'Walkthrough'
const CASE_ID = 'walkthrough-case'
const DA_ID = 'walkthrough-da'
const DOC_TITLE = 'Walkthrough samples'
const BLOCK_TOKEN = 'walkthrough.block'
const CARD_TOKEN = 'walkthrough.uniqueness'

const key = (text: string) => `walkthrough|${text.toLowerCase()}`

/** A card the way CardMirror sends one: tag, cite on the second line, and the evidence for ⌘E. */
const card = (token: string, tag: string, cite: string, body: string) => ({
  text: `${tag}\n${cite}`,
  token,
  keys: [key(tag), key(cite)],
  cites: [1],
  card: { body }
})

const cell = (item: { text: string; token: string; keys?: string[]; cites?: number[]; card?: { body: string } }) => {
  const { text, ...src } = item
  return { text, src: { ...src, title: DOC_TITLE } satisfies CellSource }
}

const UNIQUENESS = card(
  CARD_TOKEN,
  'Economy is recovering now',
  'Okafor 26',
  'Consumer spending rose for the third straight quarter and hiring has outpaced forecasts since January. Analysts who expected a contraction have revised their outlooks upward, pointing to stable prices and renewed business investment. The recovery is real, but it depends on confidence holding through the end of the year.'
)
const LINK = card(
  'walkthrough.link',
  'New federal spending spooks markets',
  'Lindqvist 25',
  'Bond markets treat unplanned federal outlays as a sign that deficits are no longer under control. Even modest programs have set off sell-offs when they arrive without offsets, because investors price in the precedent and not the dollar amount. Borrowing costs rise within days, and business investment stalls soon after.'
)
const IMPACT = card(
  'walkthrough.impact',
  'Economic decline causes great power war',
  'Marchetti 24',
  "Downturns push governments toward nationalism and diversionary conflict. As growth falls, leaders face pressure at home and find it harder to back down in a crisis abroad, while shrinking trade removes the stake rivals hold in each other's stability. The worst wars of the last century followed sharp economic contractions."
)

/** What's inside the 2NC block, so ⌘O has something to expand. */
const BLOCK_ITEMS: BlockItem[] = [
  card(
    'walkthrough.block.durable',
    'Recovery is durable - spending and hiring',
    'Okafor 26',
    'The gains are broad. Spending growth reaches every income bracket and hiring is spread across sectors, which is the pattern of a durable expansion and not a short rebound. Forecasters who called for a recession have withdrawn those calls.'
  ),
  { text: 'Their evidence predates the jobs report', token: 'walkthrough.block.analytic', keys: [key('predates')] },
  card(
    'walkthrough.block.forecasts',
    'Forecasts were revised upward this quarter',
    'Brandt 26',
    'Every major forecaster raised its growth estimate this quarter, several by a full point. The revisions follow hard data on orders and payrolls, so they reflect what has already happened and not optimism about what might.'
  )
]

function caseFlow(): Flow {
  return {
    id: CASE_ID,
    name: 'Warming',
    side: 'aff',
    rows: [
      { '1AC': 'Warming is accelerating', '1NC': 'Warming has slowed - new data' },
      { '1NC': 'Models overestimate it' },
      {},
      { '1AC': 'Warming causes extinction', '1NC': 'No extinction - adaptation' },
      {},
      {},
      { '1AC': 'Plan solves - cuts emissions', '1NC': "Can't solve - other countries emit" }
    ]
  }
}

function daFlow(): Flow {
  const header = cell({ text: 'Econ DA', token: 'walkthrough.da', keys: [key('econ da')] })
  const block = cell({ text: 'AT: Non-unique', token: BLOCK_TOKEN, keys: [key('at: non-unique')] })
  const sent = (item: ReturnType<typeof card>, answer: string): Row => {
    const { text, src } = cell(item)
    return { '1NC': text, '2AC': answer, src: { '1NC': src } }
  }
  const uniqueness = sent(UNIQUENESS, 'Non-unique - recession coming now')
  return {
    id: DA_ID,
    name: 'Econ DA',
    side: 'neg',
    rows: [
      { '1NC': header.text, src: { '1NC': { ...header.src, heading: true } } },
      {
        ...uniqueness,
        '2NC': block.text,
        src: { ...uniqueness.src, '2NC': { ...block.src, heading: true, blockItems: BLOCK_ITEMS } }
      },
      sent(LINK, 'No link - the plan is cheap'),
      sent(IMPACT, "No impact - decline doesn't cause war")
    ]
  }
}

/** A small round to practice on: a case flow to type in and an off-case flow of sent cards. */
export function practiceRound(): FlowDocument {
  return { sheets: [caseFlow(), daFlow()], activeSheet: CASE_ID }
}

// --- signals -------------------------------------------------------------------

/** Something the user did that a task can wait for. */
export type Signal =
  | `cmd:${GridCommand}`
  | 'commitDown'
  | 'commitRight'
  | 'move'
  | 'jump'
  | 'extendSelection'
  | 'copy'
  | 'paste'
  | 'undo'
  | 'gotoFlow'
  | 'switchFlow'
  | 'addFlow'
  | 'rename'
  | 'flowSpeech'
  | 'palette'
  | 'search'
  | 'note'
  | 'shortcuts'
  | 'abbreviations'
  | 'export'
  | 'zoom'
  | 'highlight'
  | 'expandBlock'

/** The parts of the app's state the walkthrough watches. */
export interface TourState {
  flows: Flow[]
  activeId: string | null
  /** A flow's name is being edited. */
  renaming: boolean
  palette: boolean
  search: boolean
  shortcuts: boolean
  note: boolean
  abbreviations: boolean
  exportDialog: boolean
  zoom: number
  /** The speech picked with "Flow the …": a new object for every pick. */
  flowing: object | null
}

/** How many cells across the round are highlighted, or how many blocks are expanded. */
function count(flows: Flow[], what: 'highlights' | 'expanded'): number {
  let n = 0
  for (const flow of flows)
    for (const row of flow.rows) {
      if (what === 'highlights') n += Object.keys(row.hl ?? {}).length
      else n += Object.values(row.src ?? {}).filter((s) => s?.expandedBlockId).length
    }
  return n
}

/** What the user just did, read off the difference between two states. */
export function stateSignals(prev: TourState, next: TourState): Signal[] {
  const out: Signal[] = []
  for (const overlay of ['palette', 'search', 'shortcuts', 'note', 'abbreviations'] as const) {
    if (!prev[overlay] && next[overlay]) out.push(overlay)
  }
  if (!prev.exportDialog && next.exportDialog) out.push('export')
  if (!prev.renaming && next.renaming) out.push('rename')
  if (next.zoom !== prev.zoom) out.push('zoom')
  if (next.flowing && next.flowing !== prev.flowing) out.push('flowSpeech')
  if (next.flows.length > prev.flows.length) out.push('addFlow')
  // Adding or deleting a flow moves the open one too; only a deliberate switch counts.
  else if (next.flows.length === prev.flows.length && next.activeId && next.activeId !== prev.activeId) {
    out.push('switchFlow')
  }
  if (next.flows !== prev.flows) {
    if (count(next.flows, 'highlights') !== count(prev.flows, 'highlights')) out.push('highlight')
    if (count(next.flows, 'expanded') > count(prev.flows, 'expanded')) out.push('expandBlock')
  }
  return out
}

/** Compile-time list of the grid's commands, so a new one can't be left out. */
const GRID_COMMANDS: Record<GridCommand, true> = {
  insertSpace: true,
  insertRowsAbove: true,
  insertRowsBelow: true,
  deleteRows: true,
  highlight: true,
  extend: true,
  toggleBlock: true,
  fillDown: true,
  fillRight: true,
  jumpToSource: true,
  skipDown: true
}

const isGridCommand = (command: Command): command is GridCommand => command in GRID_COMMANDS

/**
 * Where a key press landed: on the grid with cells selected, in a cell being typed into,
 * or anywhere else (a dialog, the note, a flow's name).
 */
export type KeyTarget = 'grid' | 'editing' | 'elsewhere'

/** What a key press means to the walkthrough. Mirrors how FlowView reads the same key. */
export function keySignals(e: KeyLike, keybinds: Keybinds, target: KeyTarget, mac?: boolean): Signal[] {
  const chord = chordOf(e, mac)
  if (!chord) return []
  const out: Signal[] = []
  if (/^Mod\+[1-9]$/.test(chord)) out.push('gotoFlow')
  if (target === 'elsewhere') return out

  const command = commandFor(keybinds, chord)
  if (command && isGridCommand(command)) {
    // Mid-edit, only some commands run; the rest of those keys stay with the text.
    if (target === 'grid' || commandDef(command).whileEditing) out.push(`cmd:${command}`)
    return out
  }
  if (target === 'editing') {
    if (chord === 'Enter') out.push('commitDown')
    else if (chord === 'Tab') out.push('commitRight')
    return out
  }

  const parts = chord.split('+')
  const mods = parts.slice(0, -1)
  if (parts[parts.length - 1].startsWith('Arrow')) {
    // ⌘ and ⌃ both jump, as in the grid.
    const jumps = mods.some((m) => m === 'Mod' || m === 'Ctrl' || m === 'Meta')
    if (mods.includes('Alt')) return out
    if (mods.includes('Shift')) out.push('extendSelection')
    if (jumps) out.push('jump')
    if (!mods.length) out.push('move')
  } else if (chord === 'Mod+C' || chord === 'Mod+X') out.push('copy')
  else if (chord === 'Mod+V') out.push('paste')
  else if (chord === 'Mod+Z') out.push('undo')
  return out
}

// --- chapters ------------------------------------------------------------------

/** A key to show beside a line: a command (shown with whatever the user bound it to) or a chord. */
export type KeyRef = Command | (string & {})

/** The chord to show for a key reference, or null for a command left without a shortcut. */
export function chordFor(ref: KeyRef, keybinds: Keybinds): string | null {
  return ref in keybinds ? keybinds[ref as Command] : ref
}

export interface Line {
  text: string
  keys?: KeyRef[]
}

/** Something to do. It's ticked once every signal in `needs` has been seen in its chapter. */
export interface Task extends Line {
  needs: Signal[]
}

export interface Chapter {
  id: string
  title: string
  intro: string
  tasks: Task[]
  /** Reference lines: worth knowing, not worth making someone do. */
  more?: Line[]
  /** The cell to put the cursor on when the chapter opens, if it's still there. */
  scene?: (flows: Flow[]) => { flowId: string; pos: Pos } | null
}

/** The cell a sent line landed in, wherever edits have moved it since. */
function cellWithToken(flows: Flow[], token: string): { flowId: string; pos: Pos } | null {
  for (const flow of flows) {
    const speeches = speechesFor(flow.side)
    for (let r = 0; r < flow.rows.length; r++) {
      const src = flow.rows[r].src
      if (!src) continue
      const c = speeches.findIndex((s) => src[s]?.token === token)
      if (c >= 0) return { flowId: flow.id, pos: { r, c } }
    }
  }
  return null
}

/** The keys that move between chapters. Arrow chords can't be bound to a command, so these never collide. */
export const NEXT_CHORD = 'Mod+Alt+ArrowRight'
export const BACK_CHORD = 'Mod+Alt+ArrowLeft'

export const CHAPTERS: Chapter[] = [
  {
    id: 'flow',
    title: 'Flow an argument',
    intro:
      "This is a practice round, and nothing in it is saved. Each column is a speech, and an answer goes on the same row as the argument it answers. The cursor is in the 2AC, beside the 1NC's first answer.",
    scene: (flows) => (flows.some((f) => f.id === CASE_ID) ? { flowId: CASE_ID, pos: { r: 0, c: 2 } } : null),
    tasks: [
      { text: 'Type an answer and finish it, moving down', keys: ['Enter'], needs: ['commitDown'] },
      { text: 'Type another and finish it, moving right', keys: ['Tab'], needs: ['commitRight'] },
      { text: 'Open two blank rows below for the next argument', keys: ['insertSpace'], needs: ['cmd:insertSpace'] },
      { text: 'Skip down three rows to start it', keys: ['skipDown'], needs: ['cmd:skipDown'] }
    ],
    more: [
      { text: 'Edit a cell in place, where typing would replace it', keys: ['Enter', 'F2'] },
      { text: 'Line break inside a cell', keys: ['Shift+Enter'] },
      { text: 'Cancel an edit', keys: ['Escape'] }
    ]
  },
  {
    id: 'move',
    title: 'Move around',
    intro: 'The grid moves like a spreadsheet, so most of what you know from Excel or Sheets already works here.',
    tasks: [
      { text: 'Move a cell at a time', keys: ['Arrows'], needs: ['move'] },
      { text: 'Jump to the edge of a run of filled cells', keys: ['Mod+Arrows'], needs: ['jump'] },
      { text: 'Stretch the selection over several cells', keys: ['Shift+Arrows'], needs: ['extendSelection'] }
    ],
    more: [
      { text: 'Next or previous cell', keys: ['Tab', 'Shift+Tab'] },
      { text: 'Up a row', keys: ['Shift+Enter'] },
      { text: 'Start or end of the row', keys: ['Home', 'End'] },
      { text: 'First or last cell', keys: ['Mod+Home', 'Mod+End'] },
      { text: 'Page up or down', keys: ['PageUp', 'PageDown'] },
      { text: 'Select everything', keys: ['Mod+A'] },
      { text: "Click a column or row header to select all of it. Drag a column's edge to resize it, and double-click the edge to reset it." }
    ]
  },
  {
    id: 'edit',
    title: 'Edit cells and rows',
    intro: 'Commands act on whatever is selected, and every change can be undone.',
    tasks: [
      { text: 'Highlight a cell you want to come back to', keys: ['highlight'], needs: ['highlight'] },
      { text: 'Copy a cell, then paste it somewhere else', keys: ['Mod+C', 'Mod+V'], needs: ['copy', 'paste'] },
      { text: 'Fill a cell from the one above it', keys: ['fillDown'], needs: ['cmd:fillDown'] },
      { text: 'Delete the selected rows', keys: ['deleteRows'], needs: ['cmd:deleteRows'] },
      { text: 'Undo that', keys: ['Mod+Z'], needs: ['undo'] }
    ],
    more: [
      { text: 'Redo', keys: ['Mod+Shift+Z'] },
      { text: 'Cut', keys: ['Mod+X'] },
      { text: 'Clear the selected cells', keys: ['Backspace'] },
      { text: 'Fill from the cell to the left', keys: ['fillRight'] },
      { text: 'Insert a row above or below', keys: ['insertRowsAbove', 'insertRowsBelow'] }
    ]
  },
  {
    id: 'flows',
    title: 'One flow per position',
    intro:
      "A round holds a flow for each advantage and each off-case position, in the tabs above the grid. Aff flows start at the 1AC and neg flows at the 1NC. Every command is in the palette, so it's the way to anything whose key you don't remember.",
    tasks: [
      { text: 'Open the palette and run “New neg flow”', keys: ['palette'], needs: ['addFlow'] },
      { text: 'Rename the flow', keys: ['renameFlow'], needs: ['rename'] },
      { text: 'Step to the next or previous flow', keys: ['nextFlow', 'prevFlow'], needs: ['switchFlow'] },
      { text: 'Go straight to a flow by its position, 1 to 9', keys: ['Mod+1'], needs: ['gotoFlow'] },
      {
        text: 'Run “Flow the 2AC” from the palette, which puts the cursor at the top of that speech on every flow',
        keys: ['palette'],
        needs: ['flowSpeech']
      }
    ],
    more: [
      { text: 'Drag a tab to reorder the flows, and click its × to delete one.' },
      { text: 'The palette can also list the flows in a sidebar in place of the tabs.' }
    ]
  },
  {
    id: 'find',
    title: 'Find things and take notes',
    intro: 'These work from anywhere in the round, whichever flow is open.',
    tasks: [
      { text: 'Search the text of every cell', keys: ['searchCells'], needs: ['search'] },
      { text: 'Open the floating note, for round notes or an RFD', keys: ['toggleNote'], needs: ['note'] },
      { text: 'Open the shortcut sheet, where any key in a box can be changed', keys: ['shortcuts'], needs: ['shortcuts'] },
      { text: 'Zoom the grid in or out', keys: ['Mod+=', 'Mod+-'], needs: ['zoom'] }
    ],
    more: [
      { text: 'Reset the zoom', keys: ['Mod+0'] },
      { text: 'The palette also switches between light and dark mode and hides the row numbers.' }
    ]
  },
  {
    id: 'cardmirror',
    title: 'Cards from CardMirror',
    intro:
      "With the Autopilot plugin loaded in CardMirror, one key there sends the card or block under its cursor to the active cell here. A sent cell has a flag in its corner, can't be edited, and remembers the line it came from. This flow's 1NC and the 2NC block under the cursor arrived that way.",
    scene: (flows) => cellWithToken(flows, BLOCK_TOKEN),
    tasks: [
      {
        text: 'Expand the block into its cards. The same key collapses it',
        keys: ['toggleBlock'],
        needs: ['expandBlock']
      },
      {
        text: 'Jump from a card to its line in CardMirror. These samples have no document behind them, so it only says so',
        keys: ['jumpToSource'],
        needs: ['cmd:jumpToSource']
      }
    ],
    more: [
      { text: 'In CardMirror, send the card or selection here', keys: ['Mod+Alt+F'] },
      { text: 'In CardMirror, select the cells a passage produced', keys: ['Mod+Alt+E'] },
      { text: "To set it up, load cardmirror-plugin/plugin.js under CardMirror's Settings, Plugins, Load plugin from file." }
    ]
  },
  {
    id: 'claude',
    title: 'Claude',
    intro:
      'Claude takes the parts of a round that are prep and not flowing. It needs an Anthropic API key, set as ANTHROPIC_API_KEY when the app starts. The cursor is on a 1NC card.',
    scene: (flows) => cellWithToken(flows, CARD_TOKEN),
    tasks: [
      {
        text: 'Extend the card. Claude writes the extension in the background and copies it to the clipboard',
        keys: ['extend'],
        needs: ['cmd:extend']
      },
      {
        text: 'Run “Abbreviations” from the palette to teach Claude your shorthand',
        keys: ['palette'],
        needs: ['abbreviations']
      },
      {
        text: 'Run “Export speech” from the palette, which writes a speech to a Word file',
        keys: ['palette'],
        needs: ['export']
      }
    ],
    more: [
      {
        text: '“Attach blockfile”, in the palette or the bar under the grid, gives a flow your .docx blocks. “Match 2AC answers to blocks” then puts the right block beside each 2AC answer, for the 2NC or the 1NR.'
      },
      { text: '“Backfill 1NC” reads the 1NC speech document and puts each position on its own flow.' }
    ]
  },
  {
    id: 'files',
    title: 'Rounds are files',
    intro:
      "Outside this practice round, each round is one .flow file that saves itself as you type, so there's no save command. Closing a file brings back the start screen and its list of recent rounds.",
    tasks: [],
    more: [
      { text: 'New flow file', keys: ['Mod+N'] },
      { text: 'Open a flow file', keys: ['Mod+Alt+O'] },
      { text: 'Import a flow from ebb or Excel', keys: ['Mod+Shift+O'] },
      { text: 'Rename the file', keys: ['Mod+Alt+R'] },
      { text: 'Save a copy somewhere else', keys: ['Mod+Shift+S'] },
      { text: 'Close the file', keys: ['Mod+W'] },
      { text: 'That covers it. The shortcut sheet lists every key, and the palette finds every command.', keys: ['shortcuts', 'palette'] }
    ]
  }
]

/** Which of a chapter's tasks are done, given the signals seen while it was open. */
export function tasksDone(chapter: Chapter, seen: readonly Signal[]): boolean[] {
  return chapter.tasks.map((task) => task.needs.every((signal) => seen.includes(signal)))
}
