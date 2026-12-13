import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Highlighter,
  Moon,
  PanelLeft,
  PanelTop,
  Plus,
  Search,
  Sun,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  SideDot
} from '@autopilot/ui'
import type { Flow, Side } from '@/lib/flows'
import type { GridZoom } from '../../../shared/view'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  flows: Flow[]
  theme: 'dark' | 'light'
  flowLayout: 'sidebar' | 'tabs'
  onSelect: (id: string) => void
  onAdd: (side: Side) => void
  onToggleTheme: () => void
  onToggleFlowLayout: () => void
  onZoom: (dir: GridZoom) => void
  onJumpToSource: () => void
  onToggleHighlight: () => void
  onStep: (dir: 1 | -1) => void
}

export function CommandPalette({
  open,
  onOpenChange,
  flows,
  theme,
  flowLayout,
  onSelect,
  onAdd,
  onToggleTheme,
  onToggleFlowLayout,
  onZoom,
  onJumpToSource,
  onToggleHighlight,
  onStep
}: Props) {
  const run = (fn: () => void) => () => {
    fn()
    onOpenChange(false)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      // Return focus to the grid (the element focused before may have unmounted on a flow switch).
      onCloseAutoFocus={(e) => {
        e.preventDefault()
        document.querySelector<HTMLInputElement>('[data-grid-editor]')?.focus()
      }}
    >
      <CommandInput placeholder="Type a command or search flows…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Actions">
          <CommandItem onSelect={run(() => onAdd('aff'))}>
            <Plus className="text-aff" /> New aff flow
          </CommandItem>
          <CommandItem onSelect={run(() => onAdd('neg'))}>
            <Plus className="text-neg" /> New neg flow
          </CommandItem>
          <CommandItem onSelect={run(onToggleTheme)}>
            {theme === 'dark' ? <Sun /> : <Moon />}
            {theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          </CommandItem>
          <CommandItem onSelect={run(onToggleFlowLayout)}>
            {flowLayout === 'tabs' ? <PanelLeft /> : <PanelTop />}
            {flowLayout === 'tabs' ? 'Show flows in sidebar' : 'Show flows as tabs'}
          </CommandItem>
          <CommandItem onSelect={run(onJumpToSource)}>
            <ExternalLink /> Jump to source in CardMirror
            <CommandShortcut>⌘J</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={run(() => onZoom('in'))}>
            <ZoomIn /> Zoom in
            <CommandShortcut>⌘=</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={run(() => onZoom('out'))}>
            <ZoomOut /> Zoom out
            <CommandShortcut>⌘−</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={run(() => onZoom('reset'))}>
            <Search /> Reset zoom to 100%
            <CommandShortcut>⌘0</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={run(onToggleHighlight)}>
            <Highlighter /> Highlight cells
            <CommandShortcut>⌘H</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={run(() => onStep(1))}>
            <ArrowRight /> Next flow
            <CommandShortcut>⌘]</CommandShortcut>
          </CommandItem>
          <CommandItem onSelect={run(() => onStep(-1))}>
            <ArrowLeft /> Previous flow
            <CommandShortcut>⌘[</CommandShortcut>
          </CommandItem>
        </CommandGroup>
        {flows.length > 0 && (
          <CommandGroup heading="Flows">
            {flows.map((flow, i) => (
              <CommandItem key={flow.id} value={`${flow.name} ${flow.id}`} onSelect={run(() => onSelect(flow.id))}>
                <SideDot side={flow.side} />
                {flow.name}
                {i < 9 && <CommandShortcut>⌘{i + 1}</CommandShortcut>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  )
}
