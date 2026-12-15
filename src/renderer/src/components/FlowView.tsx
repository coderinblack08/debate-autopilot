import {
  Fragment,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref
} from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { usePinchZoom } from '@/lib/usePinchZoom'
import { isBlockHeaderExpandable } from '@/lib/expandBlock'
import { chordOf, commandDef, commandFor, formatChord, type Command, type GridCommand, type Keybinds } from '@/lib/keybinds'
import { speechesFor, speechSide, type CellSource, type Flow, type Row, type Speech } from '@/lib/flows'
import {
  applyChanges,
  clamp,
  deleteRows,
  getCell,
  getSource,
  guardCards,
  insertRows,
  isExtended,
  jump,
  parseTSV,
  rangeOf,
  toggleHighlight,
  toTSV,
  type CellChange,
  type Pos,
  type Range
} from '@/lib/grid'
import {
  cn,
  gridCell,
  gridCellBlockChild,
  gridCellBlockToggle,
  gridCellCite,
  gridCellExtended,
  gridCellExtending,
  gridCellHighlight,
  gridCellLinked,
  gridColumnHeader,
  gridCorner,
  gridEditor,
  gridOverlay,
  gridRowHeader,
  sideText,
  Spinner,
  Statusbar,
  ZoomControl
} from '@autopilot/ui'

export type ColWidths = Partial<Record<Speech, number>>

/** What the app can ask of the mounted grid without owning its selection state. */
export interface GridHandle {
  /** The active cell: where typing, and a send from CardMirror, lands. */
  active(): Pos
  /** The active cell's link back to a CardMirror document, if it has one. */
  source(): CellSource | undefined
  /** Run a command on the selection, as its shortcut would. */
  run(command: GridCommand): void
}

interface Props {
  ref?: Ref<GridHandle>
  flow: Flow
  /** The shortcut for each command (see keybinds.ts). */
  keybinds: Keybinds
  /** Select this cell and scroll it into view. A new object re-triggers, even for the same cell. */
  goTo?: { pos: Pos } | null
  /** Jump to where a cell's text came from. Called with undefined when the cell isn't linked. */
  onJumpToSource: (source: CellSource | undefined, cellText?: string) => void
  /** The user tried to edit a card, which is read-only. */
  onReadOnly: () => void
  /** Tell the user why a command did nothing. */
  onNotice: (text: string) => void
  colWidths: ColWidths
  onColWidth: (speech: Speech, width: number | null) => void
  /** Scale of the grid alone (1 = 100%); the rest of the window never zooms. */
  zoom: number
  onZoom: (zoom: number) => void
  /** Whether the row-number gutter on the left is shown. */
  showRowNumbers: boolean
  /** Apply an edit to the active flow's rows. Returning the same array is a no-op (no undo entry). */
  onRowsChange: (fn: (rows: Row[]) => Row[]) => void
  /** CardMirror tokens of cards Claude is extending right now. */
  pendingCards?: ReadonlySet<string>
  /** Statusbar summary for any in-flight card extensions across flows. */
  pendingStatus?: string | null
  /** Cmd+E on one card: have Claude extend it and copy the result to the clipboard. */
  onExtendCard?: (at: Pos) => void
  /** Cmd+O on a block (or any cell inside an expanded block): expand or collapse it. */
  onToggleBlock?: (at: Pos) => void
  /** Optional left-aligned slot in the bottom statusbar (e.g. attached blockfile). */
  statusLeft?: ReactNode
  onUndo: () => void
  onRedo: () => void
}

/**
 * select: cells are selected, no caret; typing starts an edit.
 * enter:  edit started by typing; arrows commit and move (Excel's "Enter" mode).
 * edit:   edit started by Enter/F2/double-click; arrows move the caret.
 */
type Mode = 'select' | 'enter' | 'edit'

const MIN_ROWS = 100
const SPARE_ROWS = 10
const PAGE_ROWS = 20
/**
 * Blank rows left between arguments: Cmd+I inserts this many rows below the selection,
 * and Cmd+Enter moves past them (GAP_ROWS + 1 = 3 rows down) so 2 blank cells sit
 * between the last active cell and the new selection.
 */
const GAP_ROWS = 2
const SKIP_ROWS = GAP_ROWS + 1
const MIN_COL_WIDTH = 60

const ROW_HEADER_WIDTH = 40

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1]
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/**
 * A textarea shows a trailing newline as an empty last line, but a pre-wrap div doesn't.
 * Pad it so a cell mirroring the editor's draft is exactly as tall as the editor.
 */
const withTrailingLine = (text: string) => (text.endsWith('\n') ? text + '\u200b' : text)

/** A card's text with its cite lines muted. */
function renderCites(text: string, cites: number[]) {
  return text.split('\n').map((line, i) => (
    <Fragment key={i}>
      {i > 0 && '\n'}
      {cites.includes(i) ? <span className={gridCellCite}>{line}</span> : line}
    </Fragment>
  ))
}

export function FlowView({
  ref,
  flow,
  keybinds,
  goTo,
  onJumpToSource,
  onReadOnly,
  onNotice,
  colWidths,
  onColWidth,
  zoom,
  onZoom,
  showRowNumbers,
  onRowsChange,
  pendingCards,
  pendingStatus,
  onExtendCard,
  onToggleBlock,
  statusLeft,
  onUndo,
  onRedo
}: Props) {
  const speeches = speechesFor(flow.side)
  const maxC = speeches.length - 1

  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 })
  const [focus, setFocus] = useState<Pos>({ r: 0, c: 0 })
  const [extraRows, setExtraRows] = useState(0)
  // `rows` is the flow's content when the range was copied. A copy/cut marker refers to cells
  // by position, so once the content changes (an edit, inserted or deleted rows) it would
  // point at the wrong cells: hide it, and don't let a later paste "move" a stale cut.
  // Undo back to that exact content brings it back, since the cells are in place again.
  const [clipState, setClip] = useState<{ range: Range; cut: boolean; text: string; rows: Row[] } | null>(null)
  const clip = clipState && clipState.rows === flow.rows ? clipState : null
  const [boxes, setBoxes] = useState<{ sel?: Box; active?: Box; clip?: Box }>({})
  const [layoutTick, setLayoutTick] = useState(0)

  // Mode and draft are mirrored in refs so blur/commit handlers never see stale values.
  const [mode, setModeState] = useState<Mode>('select')
  const [draft, setDraftState] = useState('')
  const modeRef = useRef<Mode>('select')
  const draftRef = useRef('')
  const setMode = (m: Mode) => {
    modeRef.current = m
    setModeState(m)
  }
  const setDraft = (d: string) => {
    draftRef.current = d
    setDraftState(d)
  }

  const editorRef = useRef<HTMLTextAreaElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const drag = useRef<'cell' | 'col' | 'row' | null>(null)
  const scrollOnChange = useRef(false)

  // Never fewer rows than the selection reaches, so undoing an insert (or anything else
  // that shortens the flow) can't leave the active cell outside the grid.
  const rowCount = Math.max(MIN_ROWS, flow.rows.length + SPARE_ROWS, extraRows, anchor.r + 1, focus.r + 1)
  const maxR = rowCount - 1
  const sel = rangeOf(anchor, focus)
  const multi = sel.r0 !== sel.r1 || sel.c0 !== sel.c1
  const get = (r: number, c: number) => getCell(flow.rows, speeches, r, c)
  const editing = mode !== 'select'
  const activeSource = getSource(flow.rows, speeches, anchor.r, anchor.c)

  useImperativeHandle(ref, () => ({
    active: () => anchor,
    source: () => activeSource,
    run: (command) => commands[command]()
  }))

  const focusEditor = () => editorRef.current?.focus()

  useEffect(() => {
    if (!document.activeElement?.closest('[data-floating-note]')) focusEditor()
    const up = () => (drag.current = null)
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [])

  // --- selection -----------------------------------------------------------

  const select = (p: Pos, extend = false) => {
    const r = Math.max(0, p.r)
    // Navigating near the bottom grows the sheet so you can keep going.
    if (r >= rowCount - 2) setExtraRows(r + SPARE_ROWS)
    const q = { r, c: clamp(p.c, 0, maxC) }
    if (!extend) setAnchor(q)
    setFocus(q)
  }

  const selectRange = (a: Pos, b: Pos) => {
    setAnchor(a)
    setFocus(b)
  }

  useEffect(() => {
    if (!goTo) return
    scrollOnChange.current = true
    select(goTo.pos)
    // The scroll effect only runs when the focused cell changes, and this one may already be it.
    gridRef.current
      ?.querySelector(`[data-r="${goTo.pos.r}"][data-c="${goTo.pos.c}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [goTo])

  // --- editing -------------------------------------------------------------

  const write = (changes: CellChange[]) => {
    if (changes.length) onRowsChange((rows) => applyChanges(rows, speeches, guardCards(rows, speeches, changes)))
  }

  const commit = () => {
    if (modeRef.current === 'select') return
    // Typing over a cell (enter mode) replaces the argument, so it's no longer an extension;
    // editing it in place (edit mode) keeps the mark.
    const replaced = modeRef.current === 'enter'
    setMode('select')
    write([{ r: anchor.r, c: anchor.c, value: draftRef.current, ...(replaced && { ext: false }) }])
  }

  const cancel = () => {
    setMode('select')
    focusEditor()
  }

  /** `at` is the cell being edited. Cards from CardMirror are read-only, so a card gets no editor. */
  const startEdit = (value: string, m: Mode, at: Pos = anchor) => {
    if (getSource(flow.rows, speeches, at.r, at.c)) return onReadOnly()
    setDraft(value)
    setMode(m)
  }

  const commitAndMove = (dr: number, dc: number) => {
    commit()
    scrollOnChange.current = true
    select({ r: anchor.r + dr, c: anchor.c + dc })
  }

  const cellsIn = (g: Range, value: (r: number, c: number) => string): CellChange[] => {
    const out: CellChange[] = []
    for (let r = g.r0; r <= g.r1; r++)
      for (let c = g.c0; c <= g.c1; c++) out.push({ r, c, value: value(r, c) })
    return out
  }

  const clear = () => write(cellsIn(sel, () => ''))

  const fillDown = () => {
    const src = sel.r0 === sel.r1 ? sel.r0 - 1 : sel.r0
    if (src < 0) return
    write(cellsIn({ ...sel, r0: src === sel.r0 ? sel.r0 + 1 : sel.r0 }, (_, c) => get(src, c)))
  }

  const fillRight = () => {
    const src = sel.c0 === sel.c1 ? sel.c0 - 1 : sel.c0
    if (src < 0) return
    write(cellsIn({ ...sel, c0: src === sel.c0 ? sel.c0 + 1 : sel.c0 }, (r) => get(r, src)))
  }

  const highlight = () => {
    // A whole-column selection reaches into the blank rows below the flow; highlighting
    // those would only grow the sheet, so stop at the last used row.
    const whole = sel.r0 === 0 && sel.r1 === maxR
    const g = whole ? { ...sel, r1: Math.max(0, flow.rows.length - 1) } : sel
    onRowsChange((rows) => toggleHighlight(rows, speeches, g))
  }

  const extend = () => {
    if (multi) return
    onExtendCard?.(anchor)
  }

  const toggleBlock = () => {
    if (multi) return
    onToggleBlock?.(anchor)
  }

  const insertRowsAt = (at: number) => onRowsChange((rows) => insertRows(rows, at, sel.r1 - sel.r0 + 1))

  const deleteSelectedRows = () => {
    onRowsChange((rows) => deleteRows(rows, sel.r0, sel.r1))
    select({ r: sel.r0, c: anchor.c })
  }

  /** What each rebindable shortcut does here. The keys they're on come from `keybinds`. */
  const commands: Record<GridCommand, () => void> = {
    insertSpace: () => onRowsChange((rows) => insertRows(rows, sel.r1 + 1, GAP_ROWS)),
    insertRowsAbove: () => insertRowsAt(sel.r0),
    insertRowsBelow: () => insertRowsAt(sel.r1 + 1),
    deleteRows: deleteSelectedRows,
    highlight,
    extend,
    toggleBlock,
    fillDown,
    fillRight,
    jumpToSource: () => onJumpToSource(activeSource, get(anchor.r, anchor.c)),
    skipDown: () => {
      scrollOnChange.current = true
      select({ r: anchor.r + SKIP_ROWS, c: anchor.c })
    }
  }

  // --- clipboard -----------------------------------------------------------

  const copy = (cut: boolean) => {
    const values: string[][] = []
    for (let r = sel.r0; r <= sel.r1; r++) {
      const row: string[] = []
      for (let c = sel.c0; c <= sel.c1; c++) row.push(get(r, c))
      values.push(row)
    }
    // Whole-column selections would otherwise copy dozens of blank lines.
    while (values.length > 1 && values[values.length - 1].every((v) => !v)) values.pop()
    const text = toTSV(values)
    window.api.writeClipboard(text)
    setClip({ range: sel, cut, text, rows: flow.rows })
  }

  const paste = async () => {
    const text = await window.api.readClipboard()
    if (!text) return
    const data = parseTSV(text)
    const changes: CellChange[] = []

    // A cut moves: clear the source first, then write the destination. Cards keep their
    // link (and so stay read-only) when they move.
    const moved = clip?.cut && clip.text === text ? clip : null
    if (moved) {
      changes.push(...cellsIn(moved.range, () => ''))
      setClip(null)
    }

    let target: Range
    if (data.length === 1 && data[0].length === 1 && multi) {
      // One value into a range fills the whole range, like Sheets.
      target = sel
      for (let r = sel.r0; r <= sel.r1; r++)
        for (let c = sel.c0; c <= sel.c1; c++) changes.push({ r, c, value: data[0][0] })
    } else {
      const width = Math.max(...data.map((row) => row.length))
      target = {
        r0: sel.r0,
        c0: sel.c0,
        r1: sel.r0 + data.length - 1,
        c1: Math.min(sel.c0 + width - 1, maxC)
      }
      data.forEach((row, i) =>
        row.forEach((value, j) => {
          if (sel.c0 + j > maxC) return
          const from = { r: moved ? moved.range.r0 + i : -1, c: moved ? moved.range.c0 + j : -1 }
          const src = moved && getSource(moved.rows, speeches, from.r, from.c)
          // An extension stays one when it's moved; anything else pasted is new text.
          const ext = !!moved && isExtended(moved.rows, speeches, from.r, from.c)
          changes.push({ r: sel.r0 + i, c: sel.c0 + j, value, ext, ...(src ? { src } : {}) })
        })
      )
    }
    write(changes)
    if (target.r1 >= rowCount - 2) setExtraRows(target.r1 + SPARE_ROWS)
    selectRange({ r: target.r0, c: target.c0 }, { r: target.r1, c: target.c1 })
  }

  // --- keyboard ------------------------------------------------------------

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey
    // A rebindable command, if this key press is the shortcut for one of the grid's.
    const command = commandFor(keybinds, chordOf(e.nativeEvent))
    const run = command && (commands as Partial<Record<Command, () => void>>)[command]

    if (mode === 'enter' || mode === 'edit') {
      // Most commands act on selected cells, so mid-edit their keys stay with the text field.
      if (run && commandDef(command).whileEditing) {
        e.preventDefault()
        commit()
        run()
      } else if (e.key === 'Enter' && (e.altKey || e.shiftKey)) {
        // Shift+Enter or Option+Enter (Excel's binding): line break inside the cell.
        e.preventDefault()
        document.execCommand('insertText', false, '\n')
        setMode('edit')
      } else if (e.key === 'Enter') {
        e.preventDefault()
        commitAndMove(1, 0)
      } else if (e.key === 'Tab') {
        e.preventDefault()
        commitAndMove(0, e.shiftKey ? -1 : 1)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        cancel()
      } else if (e.key === 'F2') {
        e.preventDefault()
        setMode('edit')
      } else if (mode === 'enter' && ARROWS[e.key] && !mod && !e.shiftKey) {
        e.preventDefault()
        const [dr, dc] = ARROWS[e.key]
        commitAndMove(dr, dc)
      }
      return
    }

    if (run) {
      e.preventDefault()
      run()
      return
    }

    const arrow = ARROWS[e.key]
    if (arrow) {
      e.preventDefault()
      const from = e.shiftKey ? focus : anchor
      const [dr, dc] = arrow
      const to = mod
        ? jump((r, c) => get(r, c) !== '', from, dr, dc, maxR, maxC)
        : { r: clamp(from.r + dr, 0, maxR), c: clamp(from.c + dc, 0, maxC) }
      scrollOnChange.current = true
      select(to, e.shiftKey)
      return
    }

    if (mod) {
      const k = e.key.toLowerCase()
      let handled = true
      if (k === 'c') copy(false)
      else if (k === 'x') copy(true)
      else if (k === 'v') paste()
      else if (k === 'z') (e.shiftKey ? onRedo : onUndo)()
      else if (k === 'y') onRedo()
      else if (k === 'a') selectRange({ r: 0, c: 0 }, { r: maxR, c: maxC })
      else if (e.key === 'Home' || e.key === 'End') {
        // Only navigation scrolls the view; Cmd+A, copy, insert etc. leave it where it is.
        scrollOnChange.current = true
        if (e.key === 'Home') select({ r: 0, c: 0 }, e.shiftKey)
        else select({ r: Math.max(0, flow.rows.length - 1), c: maxC }, e.shiftKey)
      } else handled = false // leave Cmd+K, Cmd+1-9, Cmd+[ and ], etc. to the app
      if (handled) e.preventDefault()
      return
    }

    const move = (p: Pos, extend = e.shiftKey) => {
      e.preventDefault()
      scrollOnChange.current = true
      select(p, extend)
    }

    switch (e.key) {
      case 'Enter':
        if (e.shiftKey) move({ r: anchor.r - 1, c: anchor.c }, false)
        else {
          e.preventDefault()
          startEdit(get(anchor.r, anchor.c), 'edit')
        }
        break
      case 'F2':
        e.preventDefault()
        startEdit(get(anchor.r, anchor.c), 'edit')
        break
      case 'Tab':
        move({ r: anchor.r, c: anchor.c + (e.shiftKey ? -1 : 1) }, false)
        break
      case 'Home':
        move({ r: (e.shiftKey ? focus : anchor).r, c: 0 })
        break
      case 'End':
        move({ r: (e.shiftKey ? focus : anchor).r, c: maxC })
        break
      case 'PageDown':
        move({ r: (e.shiftKey ? focus : anchor).r + PAGE_ROWS, c: (e.shiftKey ? focus : anchor).c })
        break
      case 'PageUp':
        move({ r: (e.shiftKey ? focus : anchor).r - PAGE_ROWS, c: (e.shiftKey ? focus : anchor).c })
        break
      case 'Backspace':
      case 'Delete':
        e.preventDefault()
        clear()
        break
      case 'Escape':
        setClip(null)
        break
      // Anything printable falls through to the input and starts an edit in onChange.
    }
  }

  const onEditorChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    if (modeRef.current === 'select') {
      // Ignore native undo/paste landing in the hidden input; those are handled as grid commands.
      const type = (e.nativeEvent as InputEvent).inputType ?? ''
      if (type.startsWith('history') || type === 'insertFromPaste') return
      startEdit(e.target.value, 'enter')
    } else setDraft(e.target.value)
  }

  // --- mouse ---------------------------------------------------------------

  const hitTest = (target: EventTarget) => {
    const el = target as HTMLElement
    const cell = el.closest<HTMLElement>('[data-r]')
    if (cell) return { kind: 'cell' as const, r: +cell.dataset.r!, c: +cell.dataset.c! }
    const col = el.closest<HTMLElement>('[data-hc]')
    if (col) return { kind: 'col' as const, r: 0, c: +col.dataset.hc! }
    const row = el.closest<HTMLElement>('[data-hr]')
    if (row) return { kind: 'row' as const, r: +row.dataset.hr!, c: 0 }
    if (el.closest('[data-corner]')) return { kind: 'corner' as const, r: 0, c: 0 }
    return null
  }

  const onGridMouseDown = (e: ReactMouseEvent) => {
    const hit = hitTest(e.target)
    if (!hit) return // e.g. clicking inside the visible editor to move the caret
    e.preventDefault() // keep focus in the editor and suppress text selection
    // There's no context menu; right-click (or Ctrl+click) leaves everything as it is.
    if (e.button !== 0 || e.ctrlKey) return
    commit()

    if (hit.kind === 'cell') {
      if (e.detail >= 2 && !e.shiftKey) {
        select(hit)
        startEdit(get(hit.r, hit.c), 'edit', hit)
      } else {
        select(hit, e.shiftKey)
        drag.current = 'cell'
      }
    } else if (hit.kind === 'col') {
      selectRange({ r: 0, c: e.shiftKey ? anchor.c : hit.c }, { r: maxR, c: hit.c })
      drag.current = 'col'
    } else if (hit.kind === 'row') {
      selectRange({ r: e.shiftKey ? anchor.r : hit.r, c: 0 }, { r: hit.r, c: maxC })
      drag.current = 'row'
    } else {
      selectRange({ r: 0, c: 0 }, { r: maxR, c: maxC })
    }
    focusEditor()
  }

  const onGridMouseOver = (e: ReactMouseEvent) => {
    if (!drag.current) return
    const hit = hitTest(e.target)
    if (!hit || hit.kind === 'corner') return
    if (drag.current === 'cell' && hit.kind === 'cell') setFocus({ r: hit.r, c: hit.c })
    else if (drag.current === 'col') setFocus({ r: maxR, c: hit.c })
    else if (drag.current === 'row' && hit.kind !== 'col') setFocus({ r: hit.r, c: maxC })
  }

  const startResize = (e: ReactMouseEvent<HTMLDivElement>, speech: Speech) => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startW = e.currentTarget.parentElement!.offsetWidth
    // Widths are unzoomed px; the pointer moves in screen px.
    const move = (ev: MouseEvent) =>
      onColWidth(speech, Math.max(MIN_COL_WIDTH, Math.round(startW + (ev.clientX - startX) / zoom)))
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // --- layout --------------------------------------------------------------

  // A selection running from row 0 to the last row is a whole-column (or whole-sheet)
  // selection; keep it reaching the last row when the sheet grows, e.g. after inserting rows.
  const prevMaxR = useRef(maxR)
  useLayoutEffect(() => {
    const prev = prevMaxR.current
    prevMaxR.current = maxR
    if (maxR <= prev || sel.r0 !== 0 || sel.r1 !== prev) return
    if (focus.r === prev) setFocus((f) => ({ ...f, r: maxR }))
    else setAnchor((a) => ({ ...a, r: maxR }))
  }, [maxR])

  // Measure the selection, active cell and copy marker from the real cell elements,
  // so overlays stay correct with resized columns.
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const boxOf = (g: Range): Box | undefined => {
      const r1 = Math.min(g.r1, maxR)
      const a = grid.querySelector<HTMLElement>(`[data-r="${g.r0}"][data-c="${g.c0}"]`)
      const b = grid.querySelector<HTMLElement>(`[data-r="${r1}"][data-c="${g.c1}"]`)
      if (!a || !b) return undefined
      return {
        left: a.offsetLeft,
        top: a.offsetTop,
        width: b.offsetLeft + b.offsetWidth - a.offsetLeft,
        height: b.offsetTop + b.offsetHeight - a.offsetTop
      }
    }
    setBoxes({
      sel: boxOf(sel),
      active: boxOf({ r0: anchor.r, c0: anchor.c, r1: anchor.r, c1: anchor.c }),
      clip: clip ? boxOf(clip.range) : undefined
    })
    // flow.rows / draft: any content change can grow or shrink a row (clearing a wrapped
    // cell, deleting a row, typing), so re-measure in the same frame instead of waiting on
    // the ResizeObserver, which lags a frame and misses changes that keep the grid's size.
  }, [sel.r0, sel.r1, sel.c0, sel.c1, anchor.r, anchor.c, clip, colWidths, zoom, showRowNumbers, rowCount, layoutTick, flow.rows, draft, editing])

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const ro = new ResizeObserver(() => setLayoutTick((t) => t + 1))
    ro.observe(grid)
    return () => ro.disconnect()
  }, [])

  usePinchZoom(scrollRef, zoom, onZoom)

  // Keep the cell you're moving to in view (keyboard only; mouse drags shouldn't jump around).
  useEffect(() => {
    if (!scrollOnChange.current) return
    scrollOnChange.current = false
    gridRef.current
      ?.querySelector(`[data-r="${focus.r}"][data-c="${focus.c}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focus.r, focus.c])

  // Spreadsheet-style columns: every column has a fixed width (the --grid-col default, or
  // whatever the user dragged it to), independent of the window. A narrow window scrolls
  // sideways; a wide one leaves blank space to the right.
  const template = speeches.map((s) => (colWidths[s] ? `${colWidths[s]}px` : 'var(--grid-col)')).join(' ')

  // Before the first measurement the editor still mounts (so it can take focus), just off-grid.
  const activeBox = boxes.active ?? { left: 0, top: 0, height: 34, width: 0 }

  // Cells own only their right/bottom borders, so a box drawn on a cell would leave its
  // neighbors' lines showing as a thin gray edge outside its top/left. Grow overlays 1px
  // up/left to cover those lines, except against the sticky headers, which paint over
  // that pixel anyway.
  const cover = (b: Box, g: Range): Box => {
    const dx = g.c0 > 0 ? 1 : 0
    const dy = g.r0 > 0 ? 1 : 0
    return { left: b.left - dx, top: b.top - dy, width: b.width + dx, height: b.height + dy }
  }
  const editorBox = cover(activeBox, { r0: anchor.r, c0: anchor.c, r1: anchor.r, c1: anchor.c })

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        <div
          ref={gridRef}
          onMouseDown={onGridMouseDown}
          onMouseOver={onGridMouseOver}
          className="relative grid w-max"
          // CSS zoom scales the grid's layout, not just its paint, so it scrolls and sticks
          // correctly, and offsets measured inside it stay in the same unzoomed px as the
          // overlays positioned with them.
          style={{ gridTemplateColumns: showRowNumbers ? `${ROW_HEADER_WIDTH}px ${template}` : template, zoom }}
        >
          {/* Header row */}
          {showRowNumbers && <div data-corner className={gridCorner} />}
          {speeches.map((speech, c) => {
            const side = speechSide(speech)
            const selected = c >= sel.c0 && c <= sel.c1
            return (
              <div
                key={speech}
                data-hc={c}
                className={gridColumnHeader({ side, selected })}
              >
                {speech}
                <div
                  onMouseDown={(e) => startResize(e, speech)}
                  onDoubleClick={() => onColWidth(speech, null)}
                  className="absolute top-0 -right-1 z-10 h-full w-2 cursor-col-resize hover:bg-ring/50"
                />
              </div>
            )
          })}

          {/* Body */}
          {Array.from({ length: rowCount }, (_, r) => {
            const row = flow.rows[r]
            const rowSelected = r >= sel.r0 && r <= sel.r1
            return (
              <Fragment key={r}>
                {showRowNumbers && (
                  <div
                    data-hr={r}
                    className={gridRowHeader({ selected: rowSelected })}
                  >
                    {r + 1}
                  </div>
                )}
                {speeches.map((speech, c) => {
                  // Text wraps inside the cell; the grid row grows to fit its tallest cell.
                  // The cell being edited shows the draft, so its row grows as you type
                  // (the opaque editor sits on top of it, so the text never shows twice).
                  const live = editing && r === anchor.r && c === anchor.c
                  const source = row?.src?.[speech]
                  const extendingSource = Boolean(source && pendingCards?.has(source.token))
                  const expandableBlock = !live && isBlockHeaderExpandable(source, Boolean(flow.attachment))
                  const blockExpanded = Boolean(source?.expandedBlockId)
                  const blockToggleHint = keybinds.toggleBlock ? ` (${formatChord(keybinds.toggleBlock)})` : ''
                  return (
                    <div
                      key={speech}
                      data-r={r}
                      data-c={c}
                      className={cn(
                        gridCell,
                        'scroll-mt-(--grid-header)',
                        showRowNumbers && 'scroll-ml-10',
                        // A cell under an expanded block's heading takes the block's band instead
                        // of the linked flag: its place already says where it came from.
                        source && (source.parentBlockId ? gridCellBlockChild({ side: speechSide(speech) }) : gridCellLinked),
                        // `relative` anchors the chevron; a heading nested in a block has no flag to do it.
                        expandableBlock && 'relative pr-6',
                        extendingSource && gridCellExtending,
                        row?.hl?.[speech] && gridCellHighlight
                      )}
                    >
                      <span
                        className={cn(
                          sideText(speechSide(speech)),
                          source?.heading && 'font-semibold',
                          // The editor holds only the text, so drop the arrow while editing to keep wrapping identical.
                          !live && row?.ext?.[speech] && gridCellExtended
                        )}
                      >
                        {live ? withTrailingLine(draft) : source?.cites ? renderCites(row?.[speech] ?? '', source.cites) : row?.[speech]}
                      </span>
                      {expandableBlock && (
                        <button
                          type="button"
                          tabIndex={-1}
                          data-block-toggle
                          aria-label={blockExpanded ? 'Collapse block' : 'Expand block'}
                          title={`${blockExpanded ? 'Collapse block' : 'Expand block'}${blockToggleHint}`}
                          className={gridCellBlockToggle}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return
                            e.preventDefault()
                            e.stopPropagation()
                            commit()
                            select({ r, c })
                            onToggleBlock?.({ r, c })
                            focusEditor()
                          }}
                        >
                          {blockExpanded ? <ChevronDown /> : <ChevronRight />}
                        </button>
                      )}
                    </div>
                  )
                })}
              </Fragment>
            )
          })}

          {/* Overlays */}
          {multi && boxes.sel && (
            <div className={gridOverlay({ kind: 'selection' })} style={cover(boxes.sel, sel)} />
          )}
          {clip && boxes.clip && (
            <div className={gridOverlay({ kind: 'clipboard' })} style={cover(boxes.clip, clip.range)} />
          )}
          {boxes.active && (
            <div
              data-active-cell
              className={gridOverlay({ kind: 'active' })}
              style={cover(boxes.active, { r0: anchor.r, c0: anchor.c, r1: anchor.r, c1: anchor.c })}
            />
          )}

          {/* The one real input. In select mode it's invisible but focused, so typing,
              IME and shortcuts land here; once you type it becomes the cell editor. */}
          {(
            <textarea
              ref={editorRef}
              rows={1}
              data-grid-editor
              value={editing ? draft : ''}
              spellCheck={false}
              onChange={onEditorChange}
              onKeyDown={onKeyDown}
              onMouseDown={() => {
                if (modeRef.current === 'enter') setMode('edit')
              }}
              onBlur={commit}
              className={cn(gridEditor({ editing }), sideText(speechSide(speeches[anchor.c])))}
              style={{
                // Same outset as the active ring so the two line up, with the cell padding
                // grown by that outset so text sits and wraps exactly where the cell's does.
                left: editorBox.left,
                top: editorBox.top,
                width: editorBox.width,
                minHeight: editorBox.height,
                paddingLeft: `calc(var(--grid-cell-px) + ${editorBox.width - activeBox.width}px)`,
                paddingTop: `calc(var(--grid-cell-pt) + ${editorBox.height - activeBox.height}px)`
              }}
            />
          )}
        </div>
      </div>

      <Statusbar
        // Keep focus (and any edit in progress) in the grid; only the slider and interactive
        // statusbar menus/buttons take a press.
        onMouseDown={(e) => {
          if (e.target instanceof HTMLInputElement) return
          if (e.target instanceof Element && e.target.closest('[data-statusbar-action]')) return
          e.preventDefault()
        }}
        onMouseUp={(e) => {
          if (e.target instanceof Element && e.target.closest('[data-statusbar-action]')) return
          requestAnimationFrame(focusEditor)
        }}
      >
        {(statusLeft || pendingStatus) && (
          <div className="mr-auto flex min-w-0 items-center gap-2">
            {statusLeft}
            {pendingStatus && (
              <div role="status" className="flex min-w-0 items-center gap-1.5">
                <Spinner aria-hidden className="size-3" />
                <span className="truncate">{pendingStatus}</span>
              </div>
            )}
          </div>
        )}
        <ZoomControl value={zoom} onChange={onZoom} />
      </Statusbar>
    </div>
  )
}
