import type { ComponentProps } from 'react'
import { cn } from '../cn'

/**
 * Top bar of a window pane. Doubles as the macOS window drag handle, so interactive
 * children are opted out of dragging automatically.
 */
export function Titlebar({ className, bordered = true, ...props }: ComponentProps<'header'> & { bordered?: boolean }) {
  return (
    <header
      data-slot="titlebar"
      className={cn(
        // pt-0.5 offsets the bottom border and Source Sans' high-sitting glyphs, so text lines
        // up with the center of the macOS traffic lights.
        'drag flex h-(--titlebar) shrink-0 items-center gap-2 px-4 pt-0.5 [&_a,&_button,&_input]:no-drag',
        bordered && 'border-b',
        className
      )}
      {...props}
    />
  )
}

export function TitlebarTitle({ className, ...props }: ComponentProps<'span'>) {
  return <span data-slot="titlebar-title" className={cn('truncate font-semibold', className)} {...props} />
}
