import { useMemo, useState } from 'react'
import {
  Badge,
  CommandDialog,
  CommandFooter,
  CommandInput,
  CommandItem,
  CommandList,
  Highlight,
  Kbd
} from '@autopilot/ui'
import { speechSide, type Flow } from '@/lib/flows'
import type { Pos } from '@/lib/grid'
import { searchCells, snippet } from '@/lib/search'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  flows: Flow[]
  onJump: (flowId: string, pos: Pos) => void
}

/** ⌘P: fuzzy-search the text of every cell in every flow and jump to one. */
export function CellSearch({ open, onOpenChange, flows, onJump }: Props) {
  const [query, setQuery] = useState('')
  // Only search while open, so typing in the grid never pays for it.
  const hits = useMemo(() => (open ? searchCells(flows, query) : []), [open, flows, query])

  return (
    <CommandDialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o) setQuery('')
      }}
      title="Search cells"
      description="Search the text of every cell in every flow"
      shouldFilter={false}
      onCloseAutoFocus={(e) => {
        e.preventDefault()
        document.querySelector<HTMLInputElement>('[data-grid-editor]')?.focus()
      }}
    >
      <CommandInput placeholder="Search every cell…" value={query} onValueChange={setQuery} />
      {query.trim() && (
        <CommandList>
          {hits.length === 0 && <div className="py-6 text-center text-muted-foreground">No matching cells.</div>}
          {hits.map((hit) => {
            const shown = snippet(hit.text, hit.ranges)
            return (
              <CommandItem
                key={`${hit.flowId}:${hit.pos.r}:${hit.pos.c}`}
                value={`${hit.flowId}:${hit.pos.r}:${hit.pos.c}`}
                onSelect={() => {
                  onJump(hit.flowId, hit.pos)
                  onOpenChange(false)
                  setQuery('')
                }}
              >
                <Badge variant={speechSide(hit.speech)} className="w-9 justify-center">
                  {hit.speech}
                </Badge>
                <Highlight text={shown.text} ranges={shown.ranges} className="min-w-0 flex-1" />
                <span className="max-w-[30%] shrink-0 truncate text-muted-foreground">{hit.flowName}</span>
              </CommandItem>
            )
          })}
        </CommandList>
      )}
      <CommandFooter>
        <span>
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> navigate
        </span>
        <span>
          <Kbd>↵</Kbd> jump
        </span>
        <span>
          <Kbd>esc</Kbd> close
        </span>
      </CommandFooter>
    </CommandDialog>
  )
}
