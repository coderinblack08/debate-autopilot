import { useEffect, useRef, useState } from 'react'
import { FileInput, FilePlus, FolderOpen, GraduationCap, X } from 'lucide-react'
import { Command, CommandGroup, CommandItem, CommandList, CommandShortcut, Titlebar } from '@autopilot/ui'
import { relativeTime, type RecentDocument } from '../../../shared/document'

interface Props {
  recents: RecentDocument[]
  onNew: () => void
  onOpen: () => void
  onImport: () => void
  onWalkthrough: () => void
  /** Start with the walkthrough selected: for someone who hasn't taken it yet. */
  suggestWalkthrough: boolean
  onOpenRecent: (path: string) => void
  onRemoveRecent: (path: string) => void
}

/**
 * What the window shows with no flow open: start a new flow, open one from disk, import one
 * from ebb or Excel, take the walkthrough, or pick a recent one. Arrow keys and Enter work immediately; Cmd+1-9 open a recent flow directly.
 */
export function StartScreen({
  recents,
  onNew,
  onOpen,
  onImport,
  onWalkthrough,
  suggestWalkthrough,
  onOpenRecent,
  onRemoveRecent
}: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState(suggestWalkthrough ? 'walkthrough' : 'new')
  useEffect(() => root.current?.focus(), [])

  // Refresh relative times ("3m ago") while the screen sits open.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return
      if (/^[1-9]$/.test(e.key)) {
        const recent = recents[Number(e.key) - 1]
        if (recent) {
          e.preventDefault()
          onOpenRecent(recent.path)
        }
      } else if (e.key === 'Backspace' && recents.some((r) => r.path === selected)) {
        // Cmd+Backspace forgets the selected recent (the file stays on disk).
        e.preventDefault()
        const i = recents.findIndex((r) => r.path === selected)
        setSelected(recents[i + 1]?.path ?? recents[i - 1]?.path ?? 'new')
        onRemoveRecent(selected)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [recents, selected])

  return (
    <div className="flex h-full flex-col">
      <Titlebar bordered={false} />
      <Command
        ref={root}
        tabIndex={-1}
        value={selected}
        onValueChange={setSelected}
        // cmdk would otherwise sort and filter; there's no search here.
        shouldFilter={false}
        loop
        className="mx-auto h-auto max-h-full w-full max-w-[440px] bg-transparent px-4 pt-[14vh] pb-8 outline-none"
      >
        <h1 className="px-2 pb-3 font-semibold">Debate Autopilot</h1>
        <CommandList className="max-h-none p-0">
          <CommandGroup>
            <CommandItem value="new" onSelect={onNew}>
              <FilePlus /> New flow
              <CommandShortcut>⌘N</CommandShortcut>
            </CommandItem>
            <CommandItem value="open" onSelect={onOpen}>
              <FolderOpen /> Open…
              <CommandShortcut>⌥⌘O</CommandShortcut>
            </CommandItem>
            <CommandItem value="import" onSelect={onImport}>
              <FileInput /> Import from ebb or Excel…
              <CommandShortcut>⇧⌘O</CommandShortcut>
            </CommandItem>
            <CommandItem value="walkthrough" onSelect={onWalkthrough}>
              <GraduationCap /> Take the walkthrough
            </CommandItem>
          </CommandGroup>
          {recents.length > 0 && (
            <CommandGroup heading="Recent" className="mt-3">
              {recents.map((r, i) => (
                <CommandItem key={r.path} value={r.path} onSelect={() => onOpenRecent(r.path)} className="group" title={r.path}>
                  <span className="shrink-0 truncate">{r.name}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.folder}</span>
                  <span className="shrink-0 text-muted-foreground group-hover:hidden">{relativeTime(r.openedAt, now)}</span>
                  <button
                    aria-label={`Remove ${r.name} from recent flows`}
                    className="hidden shrink-0 cursor-pointer text-muted-foreground group-hover:block hover:text-foreground [&_svg]:size-3.5"
                    // Don't let cmdk treat the click as choosing the row.
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveRecent(r.path)
                    }}
                  >
                    <X />
                  </button>
                  <CommandShortcut className="ml-0 w-5 justify-end">{i < 9 ? `⌘${i + 1}` : ''}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </div>
  )
}
