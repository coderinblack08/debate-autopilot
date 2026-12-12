import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from 'react'
import { cn } from '@/lib/utils'
import { speechesFor, speechSide, type Flow, type Row, type Speech } from '@/lib/flows'
import {
  applyChanges,
  clamp,
  deleteRows,
  getCell,
  inRange,
  insertRows,
  jump,
  parseTSV,
  rangeOf,
  toTSV,
  type CellChange,
  type Pos,
  type Range
} from '@/lib/grid'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@/components/ui/context-menu'

export type ColWidths = Partial<Record<Speech, number>>

interface Props {
  flow: Flow
  colWidths: ColWidths
  onColWidth: (speech: Speech, width: number | null) => void
  /** Apply an edit to the active flow's rows. Returning the same array is a no-op (no undo entry). */
  onRowsChange: (fn: (rows: Row[]) => Row[]) => void
  onUndo: () => void
  onRedo: () => void
}

/**
 * select: cells are selected, no caret; typing starts an edit.
 * enter:  edit started by typing; arrows commit and move (Excel's "Enter" mode).
 * edit:   edit started by Enter/F2/double-click; arrows move the caret.
 */
type Mode = 'select' | 'enter' | 'edit'

const MIN_ROWS = 40
const SPARE_ROWS = 10
const PAGE_ROWS = 20
const MIN_COL_WIDTH = 60

/** Shared by cells and the editor so text wraps at exactly the same points in both. */
const CELL_TEXT = 'px-2 py-1 text-[14px] leading-5 whitespace-pre-wrap break-words'
const ROW_HEADER_WIDTH = 40
const AUTO_COL_MIN = 144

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

export function FlowView({ flow, colWidths, onColWidth, onRowsChange, onUndo, onRedo }: Props) {
  const speeches = speechesFor(flow.side)
  const maxC = speeches.length - 1

  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 })
  const [focus, setFocus] = useState<Pos>({ r: 0, c: 0 })
  const [extraRows, setExtraRows] = useState(0)
  const [clip, setClip] = useState<{ range: Range; cut: boolean; text: string } | null>(null)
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
  const drag = useRef<'cell' | 'col' | 'row' | null>(null)
  const scrollOnChange = useRef(false)

  const rowCount = Math.max(MIN_ROWS, flow.rows.length + SPARE_ROWS, extraRows)
  const maxR = rowCount - 1
  const sel = rangeOf(anchor, focus)
  const multi = sel.r0 !== sel.r1 || sel.c0 !== sel.c1
  const get = (r: number, c: number) => getCell(flow.rows, speeches, r, c)
  const editing = mode !== 'select'

  const focusEditor = () => editorRef.current?.focus()

  useEffect(() => {
    focusEditor()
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

  // --- editing -------------------------------------------------------------

  const write = (changes: CellChange[]) => {
    if (changes.length) onRowsChange((rows) => applyChanges(rows, speeches, changes))
  }

  const commit = () => {
    if (modeRef.current === 'select') return
    setMode('select')
    write([{ r: anchor.r, c: anchor.c, value: draftRef.current }])
  }

  const cancel = () => {
    setMode('select')
    focusEditor()
  }

  const startEdit = (value: string, m: Mode) => {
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

  const insertRowsAt = (at: number) => onRowsChange((rows) => insertRows(rows, at, sel.r1 - sel.r0 + 1))

  const deleteSelectedRows = () => {
    onRowsChange((rows) => deleteRows(rows, sel.r0, sel.r1))
    select({ r: sel.r0, c: anchor.c })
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
    setClip({ range: sel, cut, text })
  }

  const paste = async () => {
    const text = await window.api.readClipboard()
    if (!text) return
    const data = parseTSV(text)
    const changes: CellChange[] = []

    // A cut moves: clear the source first, then write the destination.
    if (clip?.cut && clip.text === text) {
      changes.push(...cellsIn(clip.range, () => ''))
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
          if (sel.c0 + j <= maxC) changes.push({ r: sel.r0 + i, c: sel.c0 + j, value })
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

    if (mode === 'enter' || mode === 'edit') {
      if (e.key === 'Enter' && e.altKey) {
        // Option+Enter: line break inside the cell, like Excel.
        e.preventDefault()
        document.execCommand('insertText', false, '\n')
        setMode('edit')
      } else if (e.key === 'Enter') {
        e.preventDefault()
        commitAndMove(e.shiftKey ? -1 : 1, 0)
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
      if (e.altKey && e.code === 'Equal') insertRowsAt(sel.r0)
      else if (e.altKey && e.code === 'Minus') deleteSelectedRows()
      else if (k === 'c') copy(false)
      else if (k === 'x') copy(true)
      else if (k === 'v') paste()
      else if (k === 'z') (e.shiftKey ? onRedo : onUndo)()
      else if (k === 'y') onRedo()
      else if (k === 'a') selectRange({ r: 0, c: 0 }, { r: maxR, c: maxC })
      else if (k === 'd') fillDown()
      else if (k === 'r') fillRight()
      else if (e.key === 'Home') select({ r: 0, c: 0 }, e.shiftKey)
      else if (e.key === 'End') select({ r: Math.max(0, flow.rows.length - 1), c: maxC }, e.shiftKey)
      else handled = false // leave Cmd+K, Cmd+1-9, etc. to the app
      if (handled) {
        e.preventDefault()
        scrollOnChange.current = true
      }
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
    const right = e.button === 2 || (e.button === 0 && e.ctrlKey)
    commit()

    if (hit.kind === 'cell') {
      if (right) {
        if (!inRange(sel, hit.r, hit.c)) select(hit)
      } else if (e.detail >= 2 && !e.shiftKey) {
        select(hit)
        startEdit(get(hit.r, hit.c), 'edit')
      } else {
        select(hit, e.shiftKey)
        drag.current = 'cell'
      }
    } else if (hit.kind === 'col') {
      const whole = sel.r0 === 0 && sel.r1 === maxR && hit.c >= sel.c0 && hit.c <= sel.c1
      if (!(right && whole)) {
        selectRange({ r: 0, c: e.shiftKey ? anchor.c : hit.c }, { r: maxR, c: hit.c })
        if (!right) drag.current = 'col'
      }
    } else if (hit.kind === 'row') {
      const whole = sel.c0 === 0 && sel.c1 === maxC && hit.r >= sel.r0 && hit.r <= sel.r1
      if (!(right && whole)) {
        selectRange({ r: e.shiftKey ? anchor.r : hit.r, c: 0 }, { r: hit.r, c: maxC })
        if (!right) drag.current = 'row'
      }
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
    const move = (ev: MouseEvent) =>
      onColWidth(speech, Math.max(MIN_COL_WIDTH, startW + ev.clientX - startX))
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // --- layout --------------------------------------------------------------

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
  }, [sel.r0, sel.r1, sel.c0, sel.c1, anchor.r, anchor.c, clip, colWidths, rowCount, layoutTick])

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const ro = new ResizeObserver(() => setLayoutTick((t) => t + 1))
    ro.observe(grid)
    return () => ro.disconnect()
  }, [])

  // Keep the cell you're moving to in view (keyboard only; mouse drags shouldn't jump around).
  useEffect(() => {
    if (!scrollOnChange.current) return
    scrollOnChange.current = false
    gridRef.current
      ?.querySelector(`[data-r="${focus.r}"][data-c="${focus.c}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focus.r, focus.c])

  const template = speeches
    .map((s) => (colWidths[s] ? `${colWidths[s]}px` : `minmax(${AUTO_COL_MIN}px, 1fr)`))
    .join(' ')
  // The grid fills the window, but never shrinks below every column's minimum; past that
  // it scrolls sideways. (Sizing it to content instead would stretch columns to fit their
  // longest unwrapped line, and nothing would wrap.)
  const minGridWidth =
    ROW_HEADER_WIDTH + speeches.reduce((sum, s) => sum + (colWidths[s] ?? AUTO_COL_MIN), 0)

  // Before the first measurement the editor still mounts (so it can take focus), just off-grid.
  const activeBox = boxes.active ?? { left: 0, top: 0, height: 28, width: 0 }
  const rowsSelected = sel.r1 - sel.r0 + 1

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="drag flex h-11 shrink-0 items-center border-b px-4">
        <span className={cn('text-sm font-semibold', flow.side === 'aff' ? 'text-aff' : 'text-neg')}>
          {flow.name}
        </span>
      </header>



      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="min-h-0 flex-1 overflow-auto">
            <div
              ref={gridRef}
              onMouseDown={onGridMouseDown}
              onMouseOver={onGridMouseOver}
              className="relative grid w-full"
              style={{ gridTemplateColumns: `${ROW_HEADER_WIDTH}px ${template}`, minWidth: minGridWidth }}
            >
              {/* Header row */}
              <div data-corner className="sticky top-0 left-0 z-40 h-7 border-r border-b bg-sidebar" />
              {speeches.map((speech, c) => {
                const side = speechSide(speech)
                const selected = c >= sel.c0 && c <= sel.c1
                return (
                  <div
                    key={speech}
                    data-hc={c}
                    className={cn(
                      'sticky top-0 z-30 h-7 border-r border-b text-center text-xs leading-7 font-bold tracking-wide',
                      side === 'aff' ? 'text-aff' : 'text-neg',
                      side === 'aff'
                        ? selected ? 'bg-aff-header-strong' : 'bg-aff-header'
                        : selected ? 'bg-neg-header-strong' : 'bg-neg-header'
                    )}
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
                    <div
                      data-hr={r}
                      className={cn(
                        'sticky left-0 z-30 border-r border-b pt-1.5 text-center text-[11px] tabular-nums',
                        rowSelected ? 'bg-accent font-semibold text-foreground' : 'bg-sidebar text-muted-foreground'
                      )}
                    >
                      {r + 1}
                    </div>
                    {speeches.map((speech, c) => {
                      // Text wraps inside the cell; the grid row grows to fit its tallest cell.
                      return (
                        <div
                          key={speech}
                          data-r={r}
                          data-c={c}
                          className={cn(CELL_TEXT, 'min-h-[29px] min-w-0 scroll-mt-7 scroll-ml-10 border-r border-b')}
                        >
                          <span className={speechSide(speech) === 'aff' ? 'text-aff' : 'text-neg'}>
                            {row?.[speech]}
                          </span>
                        </div>
                      )
                    })}
                  </Fragment>
                )
              })}

              {/* Overlays */}
              {multi && boxes.sel && (
                <div
                  className="pointer-events-none absolute z-10 border border-foreground/50 bg-foreground/[0.07]"
                  style={boxes.sel}
                />
              )}
              {clip && boxes.clip && (
                <div
                  className="pointer-events-none absolute z-10 border-2 border-dashed border-foreground/60"
                  style={boxes.clip}
                />
              )}
              {boxes.active && (
                <div
                  className="pointer-events-none absolute z-10 border-2 border-foreground"
                  style={boxes.active}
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
                  className={cn(
                    CELL_TEXT,
                    'absolute z-20 resize-none overflow-hidden outline-none [field-sizing:content]',
                    speechSide(speeches[anchor.c]) === 'aff' ? 'text-aff' : 'text-neg',
                    editing
                      ? 'bg-background shadow-lg ring-2 ring-foreground select-text ring-inset'
                      : 'pointer-events-none caret-transparent opacity-0'
                  )}
                  style={{
                    left: activeBox.left,
                    top: activeBox.top,
                    width: activeBox.width,
                    minHeight: activeBox.height
                  }}
                />
              )}
            </div>
          </div>
        </ContextMenuTrigger>

        <ContextMenuContent
          className="w-56"
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            focusEditor()
          }}
        >
          <ContextMenuItem onSelect={() => copy(true)}>
            Cut <ContextMenuShortcut>⌘X</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => copy(false)}>
            Copy <ContextMenuShortcut>⌘C</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => paste()}>
            Paste <ContextMenuShortcut>⌘V</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => insertRowsAt(sel.r0)}>
            Insert {rowsSelected > 1 ? `${rowsSelected} rows` : 'row'} above
            <ContextMenuShortcut>⌥⌘=</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => insertRowsAt(sel.r1 + 1)}>
            Insert {rowsSelected > 1 ? `${rowsSelected} rows` : 'row'} below
          </ContextMenuItem>
          <ContextMenuItem onSelect={deleteSelectedRows}>
            Delete {rowsSelected > 1 ? `${rowsSelected} rows` : 'row'}
            <ContextMenuShortcut>⌥⌘-</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={fillDown}>
            Fill down <ContextMenuShortcut>⌘D</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={fillRight}>
            Fill right <ContextMenuShortcut>⌘R</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={clear}>
            Clear <ContextMenuShortcut>⌫</ContextMenuShortcut>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
  )
}
