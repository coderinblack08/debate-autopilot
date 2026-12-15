import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { ArrowDown, ArrowUp, Check, GripVertical, Plus, X } from 'lucide-react'
import {
  BusyLabel,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Kbd,
  SortableItem,
  SortableList
} from '@autopilot/ui'
import type { BlockInfo } from '../../../shared/blockfile'
import type { FlowAttachment } from '@/lib/flows'
import { returnFocusToGrid } from '@/lib/focus'
import { callBlockfile } from '@/lib/ipc'
import {
  filterPreambleCandidates,
  preambleFromBlock,
  preambleKey,
  reorderList,
  resolvePreambleBlocks,
  type PreambleBlock
} from '@/lib/preamble'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  attachment: FlowAttachment | null
  value: PreambleBlock[]
  onSave: (path: string, entries: PreambleBlock[]) => void
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; blocks: BlockInfo[] }
  | { status: 'error'; message: string }

function blockContext(block: Pick<PreambleBlock, 'pocket' | 'hat'>): string {
  return [block.pocket, block.hat].filter(Boolean).join(' › ')
}

/**
 * Configure which Level 3 blocks from an attached `.docx` blockfile are always inserted
 * as new rows at the top of a flow (in order) when matching 2AC answers to 2NC/1NR blocks.
 * Saved per blockfile path across flows and rounds.
 */
export function BlockfilePreambleDialog({ open, onOpenChange, attachment, value, onSave }: Props) {
  const searchRef = useRef<HTMLInputElement>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-0 p-0 sm:max-w-[540px]"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          searchRef.current?.focus()
        }}
        onCloseAutoFocus={returnFocusToGrid}
      >
        {open && attachment && (
          <Editor
            key={attachment.path}
            attachment={attachment}
            initial={value}
            searchRef={searchRef}
            onCancel={() => onOpenChange(false)}
            onSave={(entries) => {
              onSave(attachment.path, entries)
              onOpenChange(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Editor({
  attachment,
  initial,
  searchRef,
  onCancel,
  onSave
}: {
  attachment: FlowAttachment
  initial: PreambleBlock[]
  searchRef: RefObject<HTMLInputElement | null>
  onCancel: () => void
  onSave: (entries: PreambleBlock[]) => void
}) {
  const [draft, setDraft] = useState<PreambleBlock[]>(initial)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' })
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    setLoadState({ status: 'loading' })
    void callBlockfile((api) => api.read(attachment.path), `Couldn't read “${attachment.name}.docx”.`).then((res) => {
      if (cancelled) return
      if (res.ok) setLoadState({ status: 'ready', blocks: res.value.blocks })
      else setLoadState({ status: 'error', message: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [attachment.path, attachment.name])

  const blocks = loadState.status === 'ready' ? loadState.blocks : []
  const resolution = useMemo(() => resolvePreambleBlocks(draft, blocks), [draft, blocks])
  const filtered = useMemo(() => filterPreambleCandidates(blocks, query), [blocks, query])
  const clampedActive = filtered.length > 0 ? Math.min(activeIdx, filtered.length - 1) : -1

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  const toggleBlock = (block: BlockInfo) => {
    const existingIdx = resolution.entryIndexByBlockIndex.get(block.index)
    if (existingIdx !== undefined) {
      setDraft((prev) => prev.filter((_, i) => i !== existingIdx))
      return
    }
    const entry = preambleFromBlock(block)
    const key = preambleKey(entry)
    setDraft((prev) => (prev.some((p) => preambleKey(p) === key) ? prev : [...prev, entry]))
  }

  const move = (from: number, to: number) => {
    setDraft((prev) => reorderList(prev, from, to))
  }

  const removeAt = (idx: number) => {
    setDraft((prev) => prev.filter((_, i) => i !== idx))
  }

  const scrollCandidateIntoView = (idx: number) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-candidate-idx="${idx}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }

  const onDialogKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      onSave(draft)
    }
  }

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (filtered.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const next = Math.min(filtered.length - 1, clampedActive + 1)
      setActiveIdx(next)
      scrollCandidateIntoView(next)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const next = Math.max(0, clampedActive - 1)
      setActiveIdx(next)
      scrollCandidateIntoView(next)
    } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && clampedActive >= 0) {
      e.preventDefault()
      toggleBlock(filtered[clampedActive])
    }
  }

  const draftKeys = draft.map(preambleKey)

  return (
    <div className="flex min-h-0 flex-col" onKeyDown={onDialogKeyDown}>
      <DialogHeader className="px-5 pt-5 pb-3">
        <DialogTitle>Preamble blocks</DialogTitle>
        <DialogDescription>
          Always insert these blocks as new rows at the top of the flow when matching 2AC answers. Saved for “
          {attachment.name}.docx” across flows.
        </DialogDescription>
      </DialogHeader>

      <div className="border-t px-5 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-2xs font-semibold text-muted-foreground">
            Top of flow order{draft.length > 0 ? ` (${draft.length})` : ''}
          </span>
          {draft.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="-mr-2 text-muted-foreground"
              onClick={() => setDraft([])}
            >
              Clear all
            </Button>
          )}
        </div>

        {draft.length === 0 ? (
          <div className="rounded-md border border-dashed px-3 py-3 text-center text-muted-foreground">
            No preamble blocks selected. Pick blocks below to insert them at the top of the flow.
          </div>
        ) : (
          <div className="flex max-h-[180px] flex-col gap-1 overflow-y-auto">
            <SortableList items={draftKeys} axis="y" onReorder={move}>
              {draft.map((entry, i) => {
                const key = draftKeys[i]
                const missing = loadState.status === 'ready' && resolution.missingEntryIndices.has(i)
                const context = blockContext(entry)
                return (
                  <SortableItem key={key} id={key} disabled={draft.length < 2}>
                    {(sortable) => (
                      <div
                        ref={sortable.ref}
                        data-preamble-row={i}
                        onPointerDown={(e) => {
                          if (e.target instanceof Element && e.target.closest('button')) return
                          sortable.onPointerDown?.(e)
                        }}
                        className={cn(
                          'flex items-center gap-2 rounded-md border bg-background px-2 py-1.5 select-none',
                          draft.length > 1 && 'cursor-grab',
                          'data-dragging:relative data-dragging:z-10 data-dragging:bg-accent data-dragging:text-accent-foreground data-dragging:shadow-sm'
                        )}
                      >
                        <GripVertical
                          className={cn(
                            'size-3.5 shrink-0 text-muted-foreground/60',
                            draft.length < 2 && 'opacity-30'
                          )}
                        />
                        <span className="w-4 shrink-0 text-center text-2xs font-medium tabular-nums text-muted-foreground">
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium" title={entry.heading}>
                            {entry.heading}
                          </div>
                          {missing ? (
                            <div className="truncate text-2xs text-destructive">Not found in file</div>
                          ) : (
                            context && (
                              <div className="truncate text-2xs text-muted-foreground" title={context}>
                                {context}
                              </div>
                            )
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={i === 0}
                            aria-label={`Move ${entry.heading} up`}
                            className="text-muted-foreground hover:text-foreground"
                            onClick={() => move(i, i - 1)}
                          >
                            <ArrowUp />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={i === draft.length - 1}
                            aria-label={`Move ${entry.heading} down`}
                            className="text-muted-foreground hover:text-foreground"
                            onClick={() => move(i, i + 1)}
                          >
                            <ArrowDown />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Remove ${entry.heading}`}
                            className="text-muted-foreground hover:text-foreground"
                            onClick={() => removeAt(i)}
                          >
                            <X />
                          </Button>
                        </div>
                      </div>
                    )}
                  </SortableItem>
                )
              })}
            </SortableList>
          </div>
        )}
      </div>

      <div className="border-t">
        <div className="px-5 pt-3 pb-2">
          <Input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={`Search blocks in ${attachment.name}.docx…`}
            aria-label="Search blocks"
            spellCheck={false}
          />
        </div>

        <div ref={listRef} className="max-h-[240px] overflow-y-auto px-3 pb-3">
          {loadState.status === 'loading' && (
            <div className="flex justify-center py-6">
              <BusyLabel>Reading {attachment.name}.docx…</BusyLabel>
            </div>
          )}
          {loadState.status === 'error' && (
            <div className="px-2 py-5 text-center text-destructive">{loadState.message}</div>
          )}
          {loadState.status === 'ready' && blocks.length === 0 && (
            <div className="px-2 py-6 text-center text-muted-foreground">
              No Level 3 block headings found in “{attachment.name}.docx”.
            </div>
          )}
          {loadState.status === 'ready' && blocks.length > 0 && filtered.length === 0 && (
            <div className="px-2 py-6 text-center text-muted-foreground">No blocks match “{query.trim()}”.</div>
          )}
          {loadState.status === 'ready' &&
            filtered.map((block, i) => {
              const selectedPos = resolution.entryIndexByBlockIndex.get(block.index)
              const selected = selectedPos !== undefined
              const context = blockContext(block)
              const highlighted = i === clampedActive
              return (
                <button
                  key={`${block.index}-${block.heading}`}
                  type="button"
                  data-candidate-idx={i}
                  onMouseEnter={() => setActiveIdx(i)}
                  onClick={() => toggleBlock(block)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none',
                    highlighted ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/50'
                  )}
                >
                  {selected ? (
                    <Check className="size-3.5 shrink-0 text-foreground" />
                  ) : (
                    <Plus className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate" title={block.heading}>
                      {block.heading}
                    </div>
                    {context && (
                      <div className="truncate text-2xs text-muted-foreground" title={context}>
                        {context}
                      </div>
                    )}
                  </div>
                  {selected && (
                    <span className="shrink-0 text-2xs font-medium tabular-nums text-muted-foreground">
                      #{selectedPos + 1}
                    </span>
                  )}
                </button>
              )
            })}
        </div>
      </div>

      <DialogFooter className="items-center border-t px-5 py-3">
        <span className="mr-auto text-2xs text-muted-foreground">
          <Kbd variant="ghost">⌘↵</Kbd> to save
        </span>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" onClick={() => onSave(draft)}>
          Save
        </Button>
      </DialogFooter>
    </div>
  )
}
