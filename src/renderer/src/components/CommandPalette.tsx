import { Moon, Plus, Sun } from 'lucide-react'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut
} from '@/components/ui/command'
import { cn } from '@/lib/utils'
import type { Flow, Side } from '@/lib/flows'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  flows: Flow[]
  theme: 'dark' | 'light'
  onSelect: (id: string) => void
  onAdd: (side: Side) => void
  onToggleTheme: () => void
}

export function CommandPalette({ open, onOpenChange, flows, theme, onSelect, onAdd, onToggleTheme }: Props) {
  const run = (fn: () => void) => () => {
    fn()
    onOpenChange(false)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      showCloseButton={false}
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
        </CommandGroup>
        {flows.length > 0 && (
          <CommandGroup heading="Flows">
            {flows.map((flow, i) => (
              <CommandItem key={flow.id} value={`${flow.name} ${flow.id}`} onSelect={run(() => onSelect(flow.id))}>
                <span className={cn('size-2 rounded-full', flow.side === 'aff' ? 'bg-aff' : 'bg-neg')} />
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
