import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '../cn'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './dropdown-menu'
import type { Side } from './side'
import { SortableItem } from './sortable'

/**
 * A row of underline tabs under the titlebar: the alternative to the Sidebar for listing
 * flows. It isn't a drag region; the titlebar above it moves the window.
 */
export function TabStrip({ className, ...props }: ComponentProps<'nav'>) {
  return (
    <nav
      data-slot="tab-strip"
      className={cn('flex h-(--tab-row) shrink-0 items-stretch gap-2 border-b pr-2 pl-2.5', className)}
      {...props}
    />
  )
}

/** Width of the fade that marks an edge with tabs scrolled out of view. */
const FADE = 32

const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i])

/**
 * The scrolling list of tabs; takes the free width. When the tabs don't fit, an edge with
 * tabs past it fades out, the vertical mouse wheel scrolls sideways, and an "N more" button
 * opens a menu built by `overflow` from the indexes of the tabs that aren't fully visible.
 */
export function TabStripContent({
  className,
  children,
  overflow,
  ...props
}: ComponentProps<'div'> & { overflow?: (hidden: number[]) => ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  const [hidden, setHidden] = useState<number[]>([])

  const measure = useCallback(() => {
    const el = scroller.current
    if (!el || !list.current) return
    // 1px slack absorbs subpixel widths that would otherwise flag a phantom overflow.
    const start = el.scrollLeft > 1
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }))
    const box = el.getBoundingClientRect()
    const next: number[] = []
    // Only tabs count: anything else in the list (like a drag library's hidden nodes) is skipped.
    list.current.querySelectorAll(':scope > [data-slot="tab-strip-item"]').forEach((tab, i) => {
      const r = tab.getBoundingClientRect()
      if (r.left < box.left - 1 || r.right > box.right + 1) next.push(i)
    })
    setHidden((h) => (sameList(h, next) ? h : next))
  }, [])

  // The row resizes with the window; the list resizes as tabs are added, renamed or closed.
  useLayoutEffect(() => {
    measure()
    const ro = new ResizeObserver(measure)
    if (scroller.current) ro.observe(scroller.current)
    if (list.current) ro.observe(list.current)
    return () => ro.disconnect()
  }, [measure])

  const fade = (on: boolean) => (on ? 'transparent' : 'black')
  const mask = `linear-gradient(to right, ${fade(edges.start)}, black ${FADE}px, black calc(100% - ${FADE}px), ${fade(edges.end)})`

  return (
    <div data-slot="tab-strip-content" className={cn('flex min-w-0 flex-1 items-stretch gap-1', className)} {...props}>
      <div
        ref={scroller}
        onScroll={measure}
        onWheel={(e) => {
          // Most mice only scroll vertically; turn that into sideways scrolling here.
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
        }}
        className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
        style={edges.start || edges.end ? { maskImage: mask } : undefined}
      >
        <div ref={list} className="flex h-full w-max items-stretch gap-3">
          {children}
        </div>
      </div>
      {overflow && hidden.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger className="flex shrink-0 cursor-default items-center gap-1 self-center rounded-sm px-1.5 py-0.5 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground data-[state=open]:text-foreground [&_svg]:size-3.5">
            {hidden.length} more <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{overflow(hidden)}</DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

const underline: Record<Side, string> = { aff: 'data-active:border-b-aff', neg: 'data-active:border-b-neg' }

/**
 * One tab: plain text, with an underline on the open one in its side's color (`tone`).
 * Give it a `sortId` inside a SortableList to make it draggable; its slot is left empty while
 * it's dragged. `lifted` is the copy that follows the pointer (SortableList's `overlay`): the
 * same tab, opaque so the ones sliding under it don't show through. Children can use
 * `group-hover:` and `group-data-active:`.
 */
export function TabStripItem({
  sortId,
  sortDisabled,
  ...props
}: TabStripItemProps & { sortId?: string; sortDisabled?: boolean }) {
  if (!sortId) return <TabStripItemBase {...props} />
  return (
    <SortableItem id={sortId} disabled={sortDisabled}>
      {(sortable) => <TabStripItemBase {...props} {...sortable} style={{ ...props.style, ...sortable.style }} />}
    </SortableItem>
  )
}

type TabStripItemProps = ComponentProps<'div'> & { active?: boolean; tone?: Side; lifted?: boolean }

function TabStripItemBase({ className, active, tone, lifted, ...props }: TabStripItemProps) {
  return (
    <div
      data-slot="tab-strip-item"
      data-active={active || undefined}
      className={cn(
        // The underline sits just above the row's border (the scroller would clip any overlap);
        // pt-0.5 balances its height so the text stays centered.
        'group flex max-w-52 shrink-0 scroll-mx-10 cursor-pointer items-center gap-1 border-b-2 border-transparent pt-0.5 pl-0.5 text-muted-foreground hover:text-foreground data-active:text-foreground data-dragging:opacity-0',
        tone ? underline[tone] : 'data-active:border-b-foreground',
        // Lifted, it's the same tab with no added chrome: just the row's own background, grown
        // 8px sideways (padding moved to match, so the text doesn't shift), so the tabs sliding
        // underneath don't show through it. h-full because nothing stretches it outside the row.
        lifted && '-mr-2 -ml-1.5 h-full cursor-grabbing bg-background pr-2 pl-2 text-foreground',
        className
      )}
      {...props}
    />
  )
}

/**
 * Close button. It always takes its space, so showing it never changes the tab's width, and
 * it's visible on the open tab and on hover.
 */
export function TabStripItemAction({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      data-slot="tab-strip-item-action"
      className={cn(
        "invisible flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground group-hover:visible group-data-active:visible hover:bg-foreground/10 hover:text-foreground [&_svg:not([class*='size-'])]:size-3",
        className
      )}
      {...props}
    />
  )
}
