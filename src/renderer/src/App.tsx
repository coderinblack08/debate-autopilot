import { useEffect, useRef, useState } from 'react'
import { Sidebar } from '@/components/Sidebar'
import { FlowView } from '@/components/FlowView'
import { CommandPalette } from '@/components/CommandPalette'
import { usePersistedState } from '@/lib/store'
import { newFlow, type Row, type Side, type Speech } from '@/lib/flows'

const HISTORY_LIMIT = 200

interface History {
  past: Row[][]
  future: Row[][]
}

/** Move focus back into the grid's (hidden) cell editor. */
const focusGrid = () => document.querySelector<HTMLInputElement>('[data-grid-editor]')?.focus()

export default function App() {
  const [state, setState] = usePersistedState()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const { flows, activeId, theme, colWidths } = state
  const active = flows.find((f) => f.id === activeId) ?? null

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
    const flow = stateRef.current.flows.find((f) => f.id === stateRef.current.activeId)
    if (!flow) return
    const rows = fn(flow.rows)
    if (rows === flow.rows) return
    const h = historyFor(flow.id)
    h.past.push(flow.rows)
    if (h.past.length > HISTORY_LIMIT) h.past.shift()
    h.future = []
    setRows(flow.id, rows)
  }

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
    // Blur first so an in-progress cell edit commits to the flow it belongs to.
    ;(document.activeElement as HTMLElement | null)?.blur()
    setState((s) => ({ ...s, activeId: id }))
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

  const setColWidth = (speech: Speech, width: number | null) =>
    setState((s) => {
      const colWidths = { ...s.colWidths }
      if (width === null) delete colWidths[speech]
      else colWidths[speech] = width
      return { ...s, colWidths }
    })

  const toggleTheme = () =>
    setState((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }))

  // Global keybinds. Capture phase so they fire even while editing a cell.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return
      if (e.key === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      } else if (/^[1-9]$/.test(e.key)) {
        const flow = flows[Number(e.key) - 1]
        if (flow) {
          e.preventDefault()
          select(flow.id)
          setPaletteOpen(false)
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [flows])

  return (
    <div className="flex h-full">
      <Sidebar
        flows={flows}
        activeId={activeId}
        onSelect={select}
        onAdd={add}
        onRename={rename}
        onDelete={remove}
      />
      {active ? (
        <FlowView
          key={active.id}
          flow={active}
          colWidths={colWidths}
          onColWidth={setColWidth}
          onRowsChange={updateRows}
          onUndo={undo}
          onRedo={redo}
        />
      ) : (
        <div className="flex flex-1 flex-col">
          <div className="drag h-11 shrink-0" />
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            Add an aff or neg flow to start. ⌘K for commands.
          </div>
        </div>
      )}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        flows={flows}
        theme={theme}
        onSelect={select}
        onAdd={add}
        onToggleTheme={toggleTheme}
      />
    </div>
  )
}
