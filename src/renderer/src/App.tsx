import { useEffect, useMemo, useRef, useState } from 'react'
import { FlowNav } from '@/components/FlowNav'
import { FlowView, type GridHandle } from '@/components/FlowView'
import { BlockfilePreambleDialog } from '@/components/BlockfilePreambleDialog'
import { BlockfileStatus } from '@/components/BlockfileStatus'
import { CommandPalette } from '@/components/CommandPalette'
import { CellSearch } from '@/components/CellSearch'
import { ShortcutsDialog } from '@/components/ShortcutsDialog'
import { UpdateButton } from '@/components/UpdateButton'
import { DeleteFlowDialog } from '@/components/DeleteFlowDialog'
import { AbbreviationsDialog } from '@/components/AbbreviationsDialog'
import { ExportSpeechDialog } from '@/components/ExportSpeechDialog'
import { BackfillConfirmDialog } from '@/components/BackfillConfirmDialog'
import { clampZoom, FloatingNote, Kbd, stepZoom, Toast } from '@autopilot/ui'
import { usePrefs } from '@/lib/store'
import { useRenaming } from '@/lib/renaming'
import { focusGrid } from '@/lib/focus'
import { callBlockfile } from '@/lib/ipc'
import { useExtendCard } from '@/lib/useExtendCard'
import { useBlockMatching } from '@/lib/useBlockMatching'
import type { PreambleBlock } from '@/lib/preamble'
import { useToggleBlock } from '@/lib/useToggleBlock'
import {
  isBlankFlow,
  newFlow,
  speechColumn,
  speechesFor,
  type CellSource,
  type FlowAttachment,
  type Row,
  type Side,
  type Speech
} from '@/lib/flows'
import { applyChanges, type Pos } from '@/lib/grid'
import { chordOf, commandFor, formatChord, resolveKeybinds } from '@/lib/keybinds'
import {
  findMatches,
  jumpMessage,
  layoutFlow,
  nextMatch,
  parseFlowRequest,
  parseRevealRequest,
  READ_ONLY_MESSAGE
} from '@/lib/cardmirror'
import {
  applyBackfill,
  BACKFILL_READ_ONLY_MESSAGE,
  backfillSummary,
  isBackfillSource,
  type SectionAssignment
} from '@/lib/backfill'
import { useBackfill } from '@/lib/useBackfill'
import type { BackfillSpeech, ParsedSpeech } from '../../shared/backfill/types'
import type { BridgeReply } from '../../shared/bridge'
import type { BlockJumpTarget } from '../../shared/blockfile'
import type { GridZoom } from '../../shared/view'
import type { FlowDocument } from '../../shared/document'
import type { FileCommand } from './Root'

const HISTORY_LIMIT = 200

interface History {
  past: Row[][]
  future: Row[][]
}

interface Props {
  /** The open file's name, shown in the titlebar. */
  name: string
  /** The file's content when it was opened. App owns it from then on. */
  initial: FlowDocument
  /** Every change, for autosave. */
  onChange: (doc: FlowDocument) => void
  onFileCommand: (cmd: FileCommand) => void
}

/** The editor for one open flow file. Remounted for each file, so undo history is per file. */
export default function App({ name, initial, onChange, onFileCommand }: Props) {
  const [prefs, setPrefs] = usePrefs()
  const [state, setState] = useState(() => ({
    flows: initial.sheets,
    activeId: initial.activeSheet,
    notes: initial.notes ?? ''
  }))
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [abbrevOpen, setAbbrevOpen] = useState(false)
  const [preambleOpen, setPreambleOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [notice, setNotice] = useState<{ text: string } | null>(null)
  /** Show a toast; does nothing for an empty message. */
  const notify = (text: string | null | undefined) => {
    if (text) setNotice({ text })
  }
  // A cell the grid should select and scroll to: after a send from CardMirror, or a reveal.
  const [goTo, setGoTo] = useState<{ flowId: string; pos: Pos } | null>(null)
  // The speech being flowed, picked in the palette. A new object per pick, so picking the
  // speech you're already on still sends the cursor back to the top of its column.
  const [flowing, setFlowing] = useState<{ speech: Speech } | null>(null)
  const grid = useRef<GridHandle>(null)
  const [renamingId, setRenamingId] = useRenaming(focusGrid)
  const { flows, activeId } = state
  const { theme, flowLayout, colWidths, showRowNumbers } = prefs
  const zoom = clampZoom(prefs.zoom)
  const keybinds = useMemo(() => resolveKeybinds(prefs.keybinds), [prefs.keybinds])

  // Autosave every change after the first render (which is just what was loaded).
  const loaded = useRef(state)
  useEffect(() => {
    if (state !== loaded.current) {
      onChange({
        sheets: state.flows,
        activeSheet: state.activeId,
        ...(state.notes ? { notes: state.notes } : {})
      })
    }
  }, [state])
  const active = flows.find((f) => f.id === activeId) ?? null
  const pendingDelete = flows.find((f) => f.id === pendingDeleteId) ?? null

  // Where the cursor goes for the speech being flowed: the top of its column. Keyed on the
  // flow as well as the pick, so every flow you switch to opens there too.
  const speechTop = useMemo(
    () => (flowing && active ? { pos: { r: 0, c: speechColumn(active.side, flowing.speech) } } : null),
    [flowing, active?.id, active?.side]
  )

  // Latest state for handlers that need to read-then-write without an updater
  // (undo history is a side effect, so it can't live inside a setState updater).
  const stateRef = useRef(state)
  stateRef.current = state
  const history = useRef(new Map<string, History>())
  const historyFor = (id: string) => {
    let h = history.current.get(id)
    if (!h) history.current.set(id, (h = { past: [], future: [] }))
    return h
  }

  const setRows = (id: string, rows: Row[]) => {
    const next = {
      ...stateRef.current,
      flows: stateRef.current.flows.map((f) => (f.id === id ? { ...f, rows } : f))
    }
    stateRef.current = next
    setState(next)
  }

  const updateRows = (fn: (rows: Row[]) => Row[]) => {
    if (stateRef.current.activeId) updateFlowRows(stateRef.current.activeId, fn)
  }

  /** Record a flow's rows as an undo step before they're replaced. */
  const pushHistory = (id: string, rows: Row[]) => {
    const h = historyFor(id)
    h.past.push(rows)
    if (h.past.length > HISTORY_LIMIT) h.past.shift()
    h.future = []
  }

  const updateFlowRows = (id: string, fn: (rows: Row[]) => Row[]) => {
    const flow = stateRef.current.flows.find((f) => f.id === id)
    if (!flow) return
    const rows = fn(flow.rows)
    if (rows === flow.rows) return
    pushHistory(flow.id, flow.rows)
    setRows(flow.id, rows)
  }

  const setAttachment = (id: string, attachment: FlowAttachment | undefined) =>
    setState((s) => ({
      ...s,
      flows: s.flows.map((f) => {
        if (f.id !== id) return f
        if (attachment) return { ...f, attachment }
        const { attachment: _dropped, ...rest } = f
        return rest
      })
    }))

  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const nameRef = useRef(name)
  nameRef.current = name

  const blockfiles = useBlockMatching({
    getFlows: () => stateRef.current.flows,
    getActiveId: () => stateRef.current.activeId,
    getAbbreviations: () => prefsRef.current.abbreviations,
    getPreamble: (path) => prefsRef.current.blockfilePreambles[path] ?? [],
    getRoundName: () => nameRef.current,
    setAttachment,
    updateFlowRows,
    onNotice: notify
  })

  const openPreamble = async () => {
    const flow = stateRef.current.flows.find((f) => f.id === stateRef.current.activeId)
    if (!flow) return notify('Open a flow and attach a blockfile to configure preamble blocks.')
    if (!flow.attachment) {
      const picked = await blockfiles.attach(flow.id)
      if (!picked) return
    }
    setPreambleOpen(true)
  }

  const savePreamble = (path: string, entries: PreambleBlock[]) => {
    setPrefs((s) => {
      const next = { ...s.blockfilePreambles }
      if (entries.length > 0) next[path] = entries
      else delete next[path]
      return { ...s, blockfilePreambles: next }
    })
  }

  const cards = useExtendCard({ onNotice: notify })
  /** Cmd+E on a card in the open flow: extend it with Claude and copy to the clipboard. */
  const extendCard = (at: Pos) => {
    const flow = stateRef.current.flows.find((f) => f.id === stateRef.current.activeId)
    if (flow) cards.extendCard(flow, at)
  }

  const blocks = useToggleBlock({
    getFlows: () => stateRef.current.flows,
    getActiveId: () => stateRef.current.activeId,
    updateFlowRows,
    onSelectCell: (flowId, pos) => setGoTo({ flowId, pos }),
    onNotice: notify
  })

  const undo = () => {
    const flow = stateRef.current.flows.find((f) => f.id === stateRef.current.activeId)
    const prev = flow && historyFor(flow.id).past.pop()
    if (!flow || !prev) return
    historyFor(flow.id).future.push(flow.rows)
    setRows(flow.id, prev)
  }

  const redo = () => {
    const flow = stateRef.current.flows.find((f) => f.id === stateRef.current.activeId)
    const next = flow && historyFor(flow.id).future.pop()
    if (!flow || !next) return
    historyFor(flow.id).past.push(flow.rows)
    setRows(flow.id, next)
  }

  const select = (id: string) => {
    // Blur first so an in-progress cell edit or rename commits to the flow it belongs to,
    // without stealing focus from the floating note while switching flows via keyboard.
    if (!document.activeElement?.closest('[data-floating-note]')) {
      ;(document.activeElement as HTMLElement | null)?.blur()
    }
    // Re-selecting the open flow leaves its cursor alone.
    if (id !== stateRef.current.activeId) setGoTo(null)
    setState((s) => ({ ...s, activeId: id }))
  }

  /** Start flowing a speech: the cursor goes to the top of its column, here and in every other flow. */
  const flowSpeech = (speech: Speech) => {
    setGoTo(null)
    setFlowing({ speech })
  }

  /** Cmd+] / Cmd+[: the next or previous flow in nav order, wrapping around the ends. */
  const step = (dir: 1 | -1) => {
    const { flows, activeId } = stateRef.current
    if (flows.length < 2) return
    const i = flows.findIndex((f) => f.id === activeId)
    select(flows[(i + dir + flows.length) % flows.length].id)
  }

  /** Select a cell, switching flows if it's in another one. */
  const jumpToCell = (flowId: string, pos: Pos) => {
    if (flowId !== stateRef.current.activeId) select(flowId)
    setGoTo({ flowId, pos })
  }

  const add = (side: Side) => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    setState((s) => {
      const flow = newFlow(side, s.flows)
      return { ...s, flows: [...s.flows, flow], activeId: flow.id }
    })
  }

  const rename = (id: string, name: string) =>
    setState((s) => ({ ...s, flows: s.flows.map((f) => (f.id === id ? { ...f, name } : f)) }))

  const remove = (id: string) => {
    history.current.delete(id)
    setState((s) => {
      const idx = s.flows.findIndex((f) => f.id === id)
      const flows = s.flows.filter((f) => f.id !== id)
      const activeId =
        s.activeId === id ? (flows[Math.min(idx, flows.length - 1)]?.id ?? null) : s.activeId
      return { ...s, flows, activeId }
    })
  }

  /** Delete a blank flow right away; ask first when it has content. */
  const requestDelete = (id: string) => {
    // Blur first so an in-progress cell edit commits before we check whether the flow is blank.
    ;(document.activeElement as HTMLElement | null)?.blur()
    const flow = stateRef.current.flows.find((f) => f.id === id)
    if (!flow) return
    if (isBlankFlow(flow)) {
      remove(id)
      if (id !== stateRef.current.activeId) focusGrid()
    } else {
      setPendingDeleteId(id)
    }
  }

  const reorder = (from: number, to: number) =>
    setState((s) => {
      const flows = [...s.flows]
      flows.splice(to, 0, ...flows.splice(from, 1))
      return { ...s, flows }
    })

  const setColWidth = (speech: Speech, width: number | null) =>
    setPrefs((s) => {
      const colWidths = { ...s.colWidths }
      if (width === null) delete colWidths[speech]
      else colWidths[speech] = width
      return { ...s, colWidths }
    })

  const setZoom = (z: number) => setPrefs((s) => ({ ...s, zoom: clampZoom(z) }))

  const zoomGrid = (dir: GridZoom) =>
    setPrefs((s) => ({ ...s, zoom: dir === 'reset' ? 1 : stepZoom(clampZoom(s.zoom), dir === 'in' ? 1 : -1) }))

  // ⌘= / ⌘− / ⌘0 are View menu accelerators in the main process; it relays them here.
  useEffect(() => window.api.onZoom(zoomGrid), [])

  const toggleTheme = () =>
    setPrefs((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }))

  const toggleFlowLayout = () =>
    setPrefs((s) => ({ ...s, flowLayout: s.flowLayout === 'tabs' ? 'sidebar' : 'tabs' }))

  const toggleRowNumbers = () =>
    setPrefs((s) => ({ ...s, showRowNumbers: !s.showRowNumbers }))

  /** Close the command palette and cell search, which give way to whatever opens next. */
  const closeOverlays = () => {
    setPaletteOpen(false)
    setSearchOpen(false)
  }

  const noteOpenRef = useRef(noteOpen)
  noteOpenRef.current = noteOpen

  const toggleNote = () => {
    if (noteOpenRef.current) {
      setNoteOpen(false)
      focusGrid()
    } else {
      if (!document.activeElement?.closest('[data-floating-note]')) {
        ;(document.activeElement as HTMLElement | null)?.blur()
      }
      closeOverlays()
      setNoteOpen(true)
    }
  }

  // --- Speech backfill -----------------------------------------------------

  const commitBackfill = (
    speech: BackfillSpeech,
    parsed: ParsedSpeech,
    assignments: SectionAssignment[],
    note?: string
  ) => {
    const prev = stateRef.current
    const result = applyBackfill(prev.flows, assignments, parsed.docTitle, speech)
    for (const id of result.updatedIds) {
      const oldFlow = prev.flows.find((f) => f.id === id)
      if (oldFlow) pushHistory(id, oldFlow.rows)
    }
    const nextActiveId = result.focusFlowId ?? prev.activeId
    const nextState = { ...prev, flows: result.flows, activeId: nextActiveId }
    stateRef.current = nextState
    setState(nextState)
    const focused = result.flows.find((f) => f.id === nextActiveId)
    if (focused) {
      setGoTo({ flowId: focused.id, pos: { r: 0, c: speechColumn(focused.side, speech) } })
    }
    notify(note ? `${backfillSummary(speech, result)} ${note}` : backfillSummary(speech, result))
  }

  const backfill = useBackfill({
    getFlows: () => stateRef.current.flows,
    onApply: commitBackfill,
    onNotice: notify
  })

  // --- CardMirror bridge ---------------------------------------------------

  /** Open an attached blockfile in Word, optionally at a block or a cell's text. */
  const openBlockfile = async (path: string, target?: BlockJumpTarget) => {
    const res = await callBlockfile((api) => api.open(path, target), "Couldn't open the attached blockfile.")
    if (!res.ok) notify(res.error)
  }

  const jumpToSource = async (source: CellSource | undefined, cellText?: string) => {
    if (!source) return notify("This cell isn't linked to a CardMirror document.")
    const docPath = source.block?.path ?? source.docPath
    if (source.token.startsWith('cmsrc1.')) {
      const res = await window.api.jumpToSource(source.token)
      if (!res.ok && docPath && (res.error === 'doc-not-open' || res.error === 'not-running') && window.api?.blockfile) {
        return openBlockfile(docPath)
      }
      return notify(jumpMessage(res, source))
    }
    if (docPath) {
      const target = source.block
        ? { blockIndex: source.block.index, heading: source.block.heading }
        : cellText
          ? { text: cellText }
          : undefined
      return openBlockfile(docPath, target)
    }
    if (isBackfillSource(source)) {
      return notify(
        source.title
          ? `This card was backfilled from “${source.title}”, not linked to CardMirror.`
          : 'This card was backfilled from an uploaded speech, not linked to CardMirror.'
      )
    }
    notify(jumpMessage(await window.api.jumpToSource(source.token), source))
  }

  /** Requests from the CardMirror plugin, relayed by the main process. */
  const onBridgeRequest = (route: string, body: unknown): BridgeReply => {
    const { flows, activeId } = stateRef.current
    const badRequest: BridgeReply = { status: 400, body: { ok: false, error: 'bad-request' } }

    if (route === '/flow') {
      const flow = flows.find((f) => f.id === activeId)
      if (!flow) return { status: 200, body: { ok: false, error: 'no-active-sheet' } }
      const req = parseFlowRequest(body)
      if (!req) return badRequest
      cards.noteSend(req)
      const speeches = speechesFor(flow.side)
      const placed = layoutFlow(req, grid.current?.active() ?? { r: 0, c: 0 }, flow.rows, speeches)
      updateRows((rows) => applyChanges(rows, speeches, placed.changes))
      setGoTo({ flowId: flow.id, pos: placed.next })
      return { status: 200, body: { ok: true, sheet: flow.name, written: placed.written } }
    }

    if (route === '/reveal') {
      const keys = parseRevealRequest(body)
      if (!keys) return badRequest
      const matches = findMatches(flows, keys)
      if (matches.length === 0) return { status: 200, body: { ok: true, matches: 0, sheets: [] } }
      const here = activeId && grid.current ? { flowId: activeId, pos: grid.current.active() } : null
      const hit = nextMatch(matches, here)
      if (hit.flowId !== activeId) select(hit.flowId)
      setGoTo({ flowId: hit.flowId, pos: hit.pos })
      return {
        status: 200,
        body: {
          ok: true,
          matches: matches.length,
          sheets: [...new Set(matches.map((m) => m.flowName))],
          selected: { sheet: hit.flowName, row: hit.pos.r, col: hit.pos.c }
        }
      }
    }

    return badRequest
  }

  // Subscribe once, but always run the latest handler.
  const bridgeHandler = useRef(onBridgeRequest)
  bridgeHandler.current = onBridgeRequest
  useEffect(() => window.api.onBridgeRequest((route, body) => bridgeHandler.current(route, body)), [])

  // Global keybinds. Capture phase so they fire even while editing a cell.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Dialogs with their own key capture handle presses themselves. Don't switch
      // flows or open overlays while confirming a delete or a backfill either.
      if (shortcutsOpen || pendingDeleteId || abbrevOpen || preambleOpen || exportOpen || backfill.pending) return
      const chord = chordOf(e)
      const command = commandFor(keybinds, chord)
      if (command === 'palette') {
        e.preventDefault()
        setSearchOpen(false)
        setPaletteOpen((o) => !o)
      } else if (command === 'shortcuts') {
        e.preventDefault()
        closeOverlays()
        setShortcutsOpen(true)
      } else if (command === 'renameFlow') {
        // Rename the open flow in its tab or sidebar row.
        e.preventDefault()
        if (activeId) {
          closeOverlays()
          setRenamingId(activeId)
        }
      } else if (command === 'searchCells') {
        e.preventDefault()
        setPaletteOpen(false)
        setSearchOpen((o) => !o)
      } else if (command === 'toggleNote') {
        e.preventDefault()
        toggleNote()
      } else if (command === 'nextFlow' || command === 'prevFlow') {
        e.preventDefault()
        step(command === 'nextFlow' ? 1 : -1)
        setPaletteOpen(false)
      } else if (chord && /^Mod\+[1-9]$/.test(chord)) {
        const flow = flows[Number(chord.slice(-1)) - 1]
        if (flow) {
          e.preventDefault()
          select(flow.id)
          closeOverlays()
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [flows, activeId, keybinds, shortcutsOpen, pendingDeleteId, abbrevOpen, preambleOpen, exportOpen, backfill.pending])

  return (
    // Tabs stack above the flow; the sidebar sits beside it.
    <div className={flowLayout === 'tabs' ? 'flex h-full flex-col' : 'flex h-full'}>
      <FlowNav
        layout={flowLayout}
        title={name}
        onRenameTitle={() => onFileCommand('rename')}
        flows={flows}
        activeId={activeId}
        onSelect={select}
        onAdd={add}
        onRename={rename}
        renamingId={renamingId}
        onRenamingChange={setRenamingId}
        onDelete={requestDelete}
        onReorder={reorder}
        onInstallUpdate={() => onFileCommand('install-update')}
      />
      {active ? (
        <FlowView
          key={active.id}
          ref={grid}
          flow={active}
          keybinds={keybinds}
          goTo={goTo?.flowId === active.id ? goTo : speechTop}
          onJumpToSource={jumpToSource}
          onReadOnly={() =>
            notify(isBackfillSource(grid.current?.source()) ? BACKFILL_READ_ONLY_MESSAGE : READ_ONLY_MESSAGE)
          }
          colWidths={colWidths}
          onColWidth={setColWidth}
          zoom={zoom}
          onZoom={setZoom}
          showRowNumbers={showRowNumbers}
          onRowsChange={updateRows}
          pendingCards={cards.pendingIn(active.id)}
          pendingStatus={cards.status ?? backfill.status}
          onExtendCard={extendCard}
          onToggleBlock={(at) => void blocks.toggleBlock(at)}
          statusLeft={
            <>
              <BlockfileStatus
                attachment={active.attachment}
                preambleCount={active.attachment ? (prefs.blockfilePreambles[active.attachment.path]?.length ?? 0) : 0}
                matching={blockfiles.isMatching(active.id)}
                onAttach={() => void blockfiles.attach(active.id)}
                onDetach={() => blockfiles.detach(active.id)}
                onMatch={(s) => void blockfiles.matchBlocks(s)}
                onPreamble={() => setPreambleOpen(true)}
                onExportDialog={() => setExportOpen(true)}
              />
              {flowLayout === 'tabs' && <UpdateButton place="statusbar" onInstall={() => onFileCommand('install-update')} />}
            </>
          }
          onUndo={undo}
          onRedo={redo}
        />
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-wrap items-center justify-center gap-1 px-6 text-center text-muted-foreground">
          Add an aff or neg flow to start. <Kbd>{formatChord(keybinds.palette ?? 'Mod+K')}</Kbd> for commands.
        </div>
      )}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        keybinds={keybinds}
        flows={flows}
        attachment={active?.attachment}
        theme={theme}
        flowLayout={flowLayout}
        showRowNumbers={showRowNumbers}
        onSelect={select}
        onAdd={add}
        onRename={activeId ? () => setRenamingId(activeId) : undefined}
        onToggleTheme={toggleTheme}
        onToggleFlowLayout={toggleFlowLayout}
        onToggleRowNumbers={toggleRowNumbers}
        onZoom={zoomGrid}
        onFileCommand={onFileCommand}
        onJumpToSource={() => jumpToSource(grid.current?.source())}
        onGridCommand={(command) => grid.current?.run(command)}
        onStep={step}
        speech={flowing?.speech ?? null}
        onFlowSpeech={flowSpeech}
        onBackfillSpeech={backfill.start}
        onSearchCells={() => setSearchOpen(true)}
        noteOpen={noteOpen}
        onToggleNote={toggleNote}
        onShortcuts={() => setShortcutsOpen(true)}
        onAbbreviations={() => setAbbrevOpen(true)}
        onAttachBlockfile={() => void blockfiles.attach()}
        onDetachBlockfile={() => blockfiles.detach()}
        onMatchBlocks={(s) => void blockfiles.matchBlocks(s)}
        onPreambleBlocks={() => void openPreamble()}
        onExportSpeech={(s, scope) => void blockfiles.exportSpeech(s, scope)}
        onExportDialog={() => setExportOpen(true)}
      />
      <AbbreviationsDialog
        open={abbrevOpen}
        onOpenChange={setAbbrevOpen}
        value={prefs.abbreviations}
        onSave={(abbreviations) => setPrefs((s) => ({ ...s, abbreviations }))}
      />
      <BlockfilePreambleDialog
        open={preambleOpen && !!active?.attachment}
        onOpenChange={setPreambleOpen}
        attachment={active?.attachment ?? null}
        value={active?.attachment ? (prefs.blockfilePreambles[active.attachment.path] ?? []) : []}
        onSave={savePreamble}
      />
      <ExportSpeechDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        flows={flows}
        activeId={activeId}
        defaultSpeech={
          flowing?.speech ??
          (active && grid.current ? speechesFor(active.side)[grid.current.active().c] : undefined)
        }
        onExport={(s, scope) => void blockfiles.exportSpeech(s, scope)}
      />
      <ShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        keybinds={keybinds}
        overrides={prefs.keybinds}
        onChange={(keybinds) => setPrefs((s) => ({ ...s, keybinds }))}
      />
      <CellSearch open={searchOpen} onOpenChange={setSearchOpen} flows={flows} onJump={jumpToCell} />
      <DeleteFlowDialog
        flow={pendingDelete}
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={() => {
          if (!pendingDelete) return
          remove(pendingDelete.id)
          setPendingDeleteId(null)
        }}
      />
      {noteOpen && (
        <FloatingNote
          value={state.notes}
          onChange={(notes) => setState((s) => ({ ...s, notes }))}
          rect={prefs.noteRect}
          onRectChange={(noteRect) => setPrefs((s) => ({ ...s, noteRect }))}
          onEscape={focusGrid}
          onClose={() => {
            setNoteOpen(false)
            focusGrid()
          }}
        />
      )}
      <BackfillConfirmDialog
        overwrites={backfill.pending?.overwrites ?? null}
        speech={backfill.pending?.speech ?? '1NC'}
        onCancel={backfill.cancel}
        onConfirm={backfill.confirm}
      />
      <Toast message={notice} onDone={() => setNotice(null)} />
    </div>
  )
}
