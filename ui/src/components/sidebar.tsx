import type { ComponentProps } from 'react'
import { cn } from '../cn'
import { SortableItem } from './sortable'

export function Sidebar({ className, ...props }: ComponentProps<'aside'>) {
  return (
    <aside
      data-slot="sidebar"
      className={cn('flex w-(--sidebar-width) shrink-0 flex-col border-r bg-sidebar', className)}
      {...props}
    />
  )
}

/** Titlebar-height spacer that clears the macOS traffic lights and drags the window. */
export function SidebarHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-header"
      className={cn('drag flex h-(--titlebar) shrink-0 items-center px-3 [&_a,&_button,&_input]:no-drag', className)}
      {...props}
    />
  )
}

export function SidebarContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-content"
      className={cn('flex flex-1 flex-col gap-px overflow-y-auto px-2', className)}
      {...props}
    />
  )
}

export function SidebarGroupLabel({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-group-label"
      className={cn('px-2 pt-3 pb-1 text-2xs font-semibold text-muted-foreground', className)}
      {...props}
    />
  )
}

export function SidebarFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="sidebar-footer" className={cn('flex gap-1 p-2', className)} {...props} />
}

/**
 * One row in the sidebar list. Give it a `sortId` inside a SortableList to make it draggable;
 * its slot is left empty while it's dragged. `lifted` is the copy that follows the pointer
 * (SortableList's `overlay`): filled like the open row, with no shadow or border. Hide-on-hover
 * pieces use `group-hover:` inside it.
 */
export function SidebarItem({
  sortId,
  sortDisabled,
  ...props
}: SidebarItemProps & { sortId?: string; sortDisabled?: boolean }) {
  if (!sortId) return <SidebarItemBase {...props} />
  return (
    <SortableItem id={sortId} disabled={sortDisabled}>
      {(sortable) => <SidebarItemBase {...props} {...sortable} style={{ ...props.style, ...sortable.style }} />}
    </SortableItem>
  )
}

type SidebarItemProps = ComponentProps<'div'> & { active?: boolean; lifted?: boolean }

function SidebarItemBase({ className, active, lifted, ...props }: SidebarItemProps) {
  return (
    <div
      data-slot="sidebar-item"
      data-active={active || undefined}
      className={cn(
        'group flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 data-dragging:opacity-0',
        lifted
          ? 'cursor-grabbing bg-accent text-accent-foreground'
          : active
            ? 'bg-accent text-accent-foreground'
            : 'hover:bg-accent/50',
        className
      )}
      {...props}
    />
  )
}

/** Small icon button that appears only while its row is hovered. */
export function SidebarItemAction({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      data-slot="sidebar-item-action"
      className={cn(
        "hidden cursor-pointer text-muted-foreground group-hover:block hover:text-foreground [&_svg:not([class*='size-'])]:size-3.5",
        className
      )}
      {...props}
    />
  )
}
